import assert from "node:assert/strict";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { access, readFile, writeFile } from "node:fs/promises";
import {
  createServer,
  type IncomingMessage,
  type RequestListener,
  type Server,
} from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

import { test, vi, type TestContext } from "vitest";

import { isServiceVariable } from "../../../src/core/service/platform/service/environment.ts";
import {
  challengeHeader,
  healthProof,
} from "../../../src/core/service/platform/service/health-proof.ts";
import { serviceIdentity } from "../../../src/core/service/platform/service/identity.ts";
import { connectService } from "../../../src/core/service/platform/service/launcher.ts";
import { wslExecutableEnv } from "../../../src/core/service/platform/service/service-process.ts";
import { windowsDataEnv } from "../../../src/core/service/platform/wsl/windows-folders.ts";
import { writeExecutable } from "../../../src/providers/cli-test-harness.ts";
import { serveTestServer, testDirectory } from "../../support/helpers.ts";
import {
  freePort,
  serviceEnv,
  stopService,
  type Service,
} from "../../support/service.ts";

const exec = promisify(execFile);

// The source launcher runs through tsx; it still starts the built dist/main.js.
const launcher = new URL(
  "../../../src/core/service/platform/service/launcher.ts",
  import.meta.url,
).href;

const tsx = import.meta.resolve("tsx");
/** The API version this build speaks. */
const { apiVersion } = serviceIdentity();

function connectProcess(service: Service, overrides?: Record<string, string>) {
  return exec(
    process.execPath,
    [
      "--import",
      tsx,
      "--input-type=module",
      "-e",
      `import { connectService } from ${JSON.stringify(launcher)}; console.log(JSON.stringify(await connectService()));`,
    ],
    { env: serviceEnv(service, overrides), timeout: 20000 },
  );
}

/**
 * Exercise launcher policy without starting a TypeScript loader for each call.
 * The first service start on a busy CI machine can outlast the default limit.
 */
function connect(env: NodeJS.ProcessEnv) {
  for (const key of Object.keys(process.env)) {
    if (isServiceVariable(key) || key === "PORT") {
      vi.stubEnv(key, undefined);
    }
  }

  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);

  return connectService(45_000);
}

/** A health body proving `token` for the request's challenge, as a real service's does. */
function health(
  req: IncomingMessage,
  token: string,
  body: Record<string, unknown>,
) {
  return JSON.stringify({
    ...body,
    proof: healthProof(token, String(req.headers[challengeHeader])),
  });
}

const data = (t: TestContext) => testDirectory(t, "launcher-test-");

function fake(t: TestContext, handler: RequestListener) {
  return serveTestServer(t, createServer(handler));
}

/**
 * Stops the service a test's launcher started in `dir`, even when the test fails.
 * Call it before connecting. A failed test first prints the logs that cleanup
 * deletes, and when each service this process spawned directly started and exited.
 */
function stopOnFinish(t: TestContext, dir: string) {
  const launches: string[] = [];

  const record = (event: string) =>
    launches.push(`${new Date().toISOString()} ${event}`);

  const onSpawn = (message: unknown) => {
    const { process: child } = message as { process: ChildProcess };

    child.once("spawn", () => {
      if (!child.spawnargs.at(-1)?.endsWith("main.js")) return;
      record(`service ${child.pid} started`);

      child.once("exit", (code, signal) =>
        record(`service ${child.pid} exited with ${code ?? signal}`),
      );
    });
  };

  subscribe("child_process", onSpawn);

  t.onTestFinished(async () => {
    unsubscribe("child_process", onSpawn);

    if (t.task.result?.state === "fail") {
      record("collecting logs");
      console.error(launches.join("\n"));

      for (const name of ["service.log", "service.jsonl"]) {
        const log = await readFile(join(dir, name), "utf8").catch(String);
        console.error(`${name}:\n${log}`);
      }
    }

    await stopService({ data: dir }).catch(() => {});
  });
}

/** Pauses a spawned service before it acquires the lease so launch races are repeatable. */
async function pausedConnect(t: TestContext, dir: string, name: string) {
  const started = join(dir, `${name}-started.json`);
  const release = join(dir, `${name}-release`);
  const preload = join(dir, `${name}-preload.mjs`);

  await writeFile(
    preload,
    `import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { setTimeout } from "node:timers/promises";
if (process.argv[1]?.endsWith("main.js") && process.env.PORT) {
  await writeFile(${JSON.stringify(started)}, JSON.stringify({ port: process.env.PORT, pid: process.pid }));
  while (!existsSync(${JSON.stringify(release)})) await setTimeout(20);
}`,
  );

  t.onTestFinished(async () => {
    try {
      const { pid } = JSON.parse(await readFile(started, "utf8"));
      process.kill(pid);
    } catch {}
  });

  const connection = connectProcess(
    { data: dir },
    {
      NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import=${pathToFileURL(preload).href}`,
    },
  );

  // Retain the rejection for the caller without leaving it unhandled during setup.
  void connection.catch(() => {});

  const { port } = await vi.waitFor(
    async () => {
      const status = JSON.parse(await readFile(started, "utf8"));
      assert.ok(Number(status.port) > 0, JSON.stringify(status));

      return status;
    },
    { timeout: 5000 },
  );

  return {
    connection,
    port: Number(port),
    release: () => writeFile(release, ""),
  };
}

/** A fake service with the given identity that records drain requests. */
async function identified(
  t: TestContext,
  { running = 0, starting = false, ...identity }: Record<string, unknown>,
  onDrain: (server: Server) => void = () => {},
) {
  const drains: string[] = [];

  const server = createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");

    if (req.url === "/health") {
      res.statusCode = starting ? 503 : 200;

      res.end(
        health(req, "handoff-token", {
          service: "subagent-platform",
          status: starting ? "starting" : "ok",
          ...identity,
        }),
      );

      starting = false;

      return;
    }

    if (req.url === "/api/service/drain") {
      drains.push(req.headers.authorization ?? "");
      res.statusCode = 202;
      res.end(JSON.stringify({ status: "draining", running }));
      onDrain(server);

      return;
    }

    res.end("{}");
  });

  const origin = await serveTestServer(t, server);

  return { origin, drains };
}

/**
 * A stand-in for `wsl.exe` inside a distro. It records its command line and
 * runs the command after `--exec` with a bare environment, as WSL does. It also
 * keeps the starter's request, which holds the service's environment.
 */
async function fakeWsl(
  dir: string,
  command = 'shift 3; tee "$0.stdin" | env -i PATH="$PATH" HOME="$HOME" "$@"',
) {
  const path = await writeExecutable(
    join(dir, "wsl.exe"),
    `echo "$WSL_INTEROP $@" >> "$0.log"\n${command}`,
  );

  return {
    [wslExecutableEnv]: path,
    [windowsDataEnv]: dir,
    WSL_DISTRO_NAME: "Test",
  };
}

/** A data directory whose service.json describes a service at `origin`. */
async function serviceData(
  t: TestContext,
  origin: string,
  installRoot = resolve("."),
) {
  const dir = await data(t);

  await writeFile(
    join(dir, "service.json"),
    JSON.stringify({ origin, installRoot }),
  );

  await writeFile(join(dir, "admin-token"), "handoff-token");

  return dir;
}

test("launcher uses a service it didn't start whatever its version, and never drains it", async (t) => {
  const { origin, drains } = await identified(t, {
    version: "0.0.1",
    apiVersion,
    launcher: "foreground",
  });

  const dir = await serviceData(t, origin, "/removed/install");
  const result = await connect({ SUBAGENT_PLATFORM_DATA: dir });

  assert.deepEqual(result, { origin, token: "handoff-token" });

  assert.deepEqual(drains, []);
});

test("launcher refuses an incompatible foreground service even after recovery", async (t) => {
  const { origin, drains } = await identified(t, {
    starting: true,
    version: "9.0.0",
    apiVersion: 99,
    launcher: "foreground",
  });

  const dir = await serviceData(t, origin);

  await assert.rejects(
    connect({ SUBAGENT_PLATFORM_DATA: dir }),
    /different Subagent Platform service \(version 9\.0\.0, not started by the plugin\)/,
  );

  assert.deepEqual(drains, []);
  await assert.rejects(access(join(dir, "service.log")));
});

test("launcher keeps using an older plugin service on the same API while it drains, and reports its replacement", async (t) => {
  const { origin, drains } = await identified(t, {
    version: "0.0.1",
    apiVersion,
    launcher: "stdio",
    running: 1,
  });

  const dir = await serviceData(t, origin);
  const metadata = join(dir, "service.json");
  await writeFile(metadata, JSON.stringify({ origin, pid: 1 }));

  const { draining, ...result } = await connect({
    SUBAGENT_PLATFORM_DATA: dir,
  });

  assert.deepEqual(result, { origin, token: "handoff-token" });

  assert.deepEqual(drains, ["Bearer handoff-token"]);
  assert.ok(draining);

  // The replacement answers on the same port, so only its metadata tells.
  await writeFile(metadata, JSON.stringify({ origin, pid: 2 }));

  await draining();
});

test.for([
  { kind: "idle", api: apiVersion, running: 0 },
  { kind: "incompatible", api: 0, running: 1 },
])(
  "launcher waits for an $kind plugin service to exit before returning its replacement",
  async ({ api, running }, t) => {
    const { origin, drains } = await identified(
      t,
      { version: "0.0.1", apiVersion: api, launcher: "stdio", running },
      // The old service exits once asked to drain.
      (server) => {
        server.close();
        server.closeAllConnections();
      },
    );

    const dir = await serviceData(t, origin, join(tmpdir(), "removed-install"));
    stopOnFinish(t, dir);
    const result = await connect({ SUBAGENT_PLATFORM_DATA: dir });
    assert.equal(result.origin, origin);
    assert.equal(result.draining, undefined);
    assert.deepEqual(drains, ["Bearer handoff-token"]);

    const health = await (await fetch(`${origin}/health`)).json();
    assert.equal(health.launcher, "stdio");
    assert.equal(health.apiVersion, apiVersion);

    const metadata = JSON.parse(
      await readFile(join(dir, "service.json"), "utf8"),
    );

    assert.equal(metadata.installRoot, resolve("."));
  },
);

test.for(process.platform === "win32" ? ["directly"] : ["directly", "in WSL"])(
  "launcher starts the service %s again once a stopping service releases the lease",
  async (mode, t) => {
    const dir = await data(t);
    const wsl = mode === "in WSL" ? await fakeWsl(dir) : {};
    stopOnFinish(t, dir);
    const port = await freePort();

    // A stopping service: it still holds the lease but no longer listens.
    const stopping = spawn(process.execPath, [
      "-e",
      "setTimeout(() => {}, 60000)",
    ]);

    const connecting = writeFile(
      join(dir, "service.pid"),
      String(stopping.pid),
    ).then(() =>
      connect({
        ...wsl,
        SUBAGENT_PLATFORM_DATA: dir,
        PORT: String(port),
      }),
    );

    // A failed assertion can release the lease while the launcher is still retrying.
    t.onTestFinished(async () => {
      stopping.kill();
      await connecting;
    });

    // Wait for the first launch to report the held lease before releasing it.
    // The lock file's path can wrap in this output, so match the heading.
    await vi.waitFor(
      async () => {
        const output = await readFile(join(dir, "service.log"), "utf8");
        assert.match(output, /A live service already owns this data directory/);
      },
      { timeout: 5000 },
    );

    stopping.kill();
    const result = await connecting;
    assert.equal(result.origin, `http://127.0.0.1:${port}`);

    const health = await (await fetch(`${result.origin}/health`)).json();
    assert.equal(health.status, "ok");
    assert.equal(health.launcher, "stdio");

    if (mode === "in WSL") {
      const commands = await readFile(join(dir, "wsl.exe.log"), "utf8");

      // The environment stays off the command line, where other users can read it.
      for (const command of commands.trimEnd().split("\n")) {
        assert.equal(
          command,
          `/run/WSL/1_interop -d Test --exec ${process.execPath} ${resolve("dist/start-service.js")}`,
        );
      }

      // A proxy of an earlier release can't use a service for Windows apps.
      const refused = await fetch(`${result.origin}/api/tools/list_projects`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${result.token}`,
          "X-Subagent-Platform": "1",
        },
      });

      assert.equal(refused.status, 409);

      // Neither the starter nor the service depends on the proxy's session.
      const request = await readFile(join(dir, "wsl.exe.stdin"), "utf8");
      assert.equal(JSON.parse(request).env.WSL_INTEROP, "/run/WSL/1_interop");
    }
  },
);

test.skipIf(process.platform === "win32")(
  "launcher reports why WSL could not start the service",
  async (t) => {
    const dir = await data(t);
    const wsl = await fakeWsl(dir, "echo no interop >&2; exit 1");

    await assert.rejects(
      connect({
        ...wsl,
        SUBAGENT_PLATFORM_DATA: dir,
        PORT: String(await freePort()),
      }),
      /WSL could not start the Subagent Platform service \(exit code 1\): no interop/,
    );
  },
);

test("launcher moves off a port another data directory's service holds and later launchers follow", async (t) => {
  const dir = await data(t);
  stopOnFinish(t, dir);

  // Nothing has created a token in this data directory yet.
  const { origin: unrelated } = await identified(t, {
    apiVersion,
    launcher: "stdio",
  });

  await writeFile(
    join(dir, "service.json"),
    JSON.stringify({ origin: unrelated }),
  );

  const moved = await connect({ SUBAGENT_PLATFORM_DATA: dir });

  assert.notEqual(moved.origin, unrelated);

  assert.deepEqual(await connect({ SUBAGENT_PLATFORM_DATA: dir }), moved);
});

test("a service in WSL is refused by apps it doesn't run for", async (t) => {
  const { origin, drains } = await identified(t, {
    apiVersion,
    launcher: "stdio",
  });

  const dir = await serviceData(t, origin);

  await assert.rejects(
    connect({ SUBAGENT_PLATFORM_DATA: dir, [windowsDataEnv]: "/mnt/c/data" }),
    /already running in this WSL distro for apps on Linux/,
  );

  await writeFile(
    join(dir, "service.json"),
    JSON.stringify({ origin, windowsData: "/mnt/c/data" }),
  );

  await assert.rejects(
    connect({ SUBAGENT_PLATFORM_DATA: dir }),
    /for apps on Windows that keep their data in \/mnt\/c\/data/,
  );

  assert.deepEqual(drains, []);
});

test("a chosen port another program holds fails with a clear message", async (t) => {
  const dir = await data(t);

  const unrelated = await fake(t, (_req, res) => {
    res.end(JSON.stringify({ service: "other-service" }));
  });

  await assert.rejects(
    connect({
      SUBAGENT_PLATFORM_DATA: dir,
      PORT: new URL(unrelated).port,
    }),
    /Port \d+ is already in use by another program/,
  );

  await assert.rejects(access(join(dir, "service.log")));
});

test("launcher follows newly published metadata when a relocating service holds the lease", async (t) => {
  const { origin } = await identified(t, {
    apiVersion,
    launcher: "foreground",
  });

  const dir = await serviceData(t, origin);

  const unrelated = await fake(t, (_req, res) => {
    // The winning service publishes its new origin after this proxy read the old one.
    writeFileSync(join(dir, "service.json"), JSON.stringify({ origin }));
    res.end("another app");
  });

  await writeFile(
    join(dir, "service.json"),
    JSON.stringify({ origin: unrelated }),
  );

  await writeFile(join(dir, "service.pid"), String(process.pid));

  assert.deepEqual(await connect({ SUBAGENT_PLATFORM_DATA: dir }), {
    origin,
    token: "handoff-token",
  });

  await assert.rejects(access(join(dir, "service.log")));
});

test("launcher never relocates or spawns when the health response body times out", async (t) => {
  const dir = await data(t);
  stopOnFinish(t, dir);

  const origin = await fake(t, (_req, res) => res.flushHeaders());
  await writeFile(join(dir, "service.json"), JSON.stringify({ origin }));

  await assert.rejects(
    connect({ SUBAGENT_PLATFORM_DATA: dir }),
    /TimeoutError/,
  );

  await assert.rejects(access(join(dir, "service.log")));
});

test("authentication failure never authorizes auto-start", async (t) => {
  const dir = await data(t);

  // A service that proves the token but rejects it speaks another protocol.
  const denied = await fake(t, (req, res) => {
    if (req.url === "/health") {
      res.end(health(req, "wrong", { service: "subagent-platform" }));
    } else {
      res.statusCode = 401;
      res.end("{}");
    }
  });

  await writeFile(
    join(dir, "service.json"),
    JSON.stringify({ origin: denied }),
  );

  await writeFile(join(dir, "admin-token"), "wrong");

  await assert.rejects(
    connect({ SUBAGENT_PLATFORM_DATA: dir }),
    /token or protocol mismatch/,
  );

  await assert.rejects(access(join(dir, "service.log")));
});

test("launcher moves off a listener that can't prove it holds the token, without sending it", async (t) => {
  const dir = await data(t);
  stopOnFinish(t, dir);
  const sent: string[] = [];

  // Another user's process on the port, imitating the service.
  const impostor = await fake(t, (req, res) => {
    if (req.headers.authorization) sent.push(req.headers.authorization);

    res.end(
      req.url === "/health"
        ? health(req, "guessed-token", {
            service: "subagent-platform",
            status: "ok",
            apiVersion,
          })
        : "{}",
    );
  });

  await writeFile(
    join(dir, "service.json"),
    JSON.stringify({ origin: impostor }),
  );

  await writeFile(join(dir, "admin-token"), "secret-token");

  const moved = await connect({ SUBAGENT_PLATFORM_DATA: dir });

  assert.notEqual(moved.origin, impostor);
  assert.deepEqual(sent, []);
});

test.for(["recovery", "dropped connection"] as const)(
  "launcher waits through %s without spawning",
  async (reason, t) => {
    const dir = await data(t);
    let probes = 0;
    let authChecks = 0;
    const recovering = reason === "recovery";

    const origin = await fake(t, (req, res) => {
      if (req.url !== "/health") {
        assert.equal(req.headers.authorization, "Bearer recovery-token");
        authChecks++;
        if (!recovering && authChecks === 1) req.socket.destroy();
        else res.end("{}");

        return;
      }

      probes++;

      if (!recovering && probes < 3) {
        // A stopping service can close the socket before or during its response.
        if (probes === 1) {
          res.writeHead(200, { "Content-Length": 100, Connection: "close" });
          res.end("{");
        } else {
          req.socket.destroy();
        }

        return;
      }

      res.statusCode = probes < 3 ? 503 : 200;

      res.end(
        health(req, "recovery-token", {
          service: "subagent-platform",
          status: probes < 3 ? "starting" : "ok",
          apiVersion,
        }),
      );
    });

    await writeFile(join(dir, "service.json"), JSON.stringify({ origin }));
    // A trailing newline in the token file is not part of the token.
    await writeFile(join(dir, "admin-token"), "recovery-token\n");

    const result = await connect({
      SUBAGENT_PLATFORM_DATA: dir,
      PORT: recovering ? undefined : new URL(origin).port,
    });

    assert.deepEqual(result, { origin, token: "recovery-token" });
    assert.equal(probes, recovering ? 3 : 4);
    assert.equal(authChecks, recovering ? 1 : 2);
    await assert.rejects(access(join(dir, "service.log")));
  },
);

test("launcher rejects remote and credential-bearing service URLs", async (t) => {
  const dir = await data(t);

  for (const url of [
    "https://127.0.0.1:17317",
    "http://example.com",
    "http://user:password@127.0.0.1:17317",
    "http://127.0.0.1:17317/path",
  ]) {
    await assert.rejects(
      connect({
        SUBAGENT_PLATFORM_DATA: dir,
        SUBAGENT_PLATFORM_URL: url,
      }),
      /plain loopback/,
    );
  }

  await assert.rejects(access(join(dir, "service.log")));
});

test(
  "concurrent packaged launchers share one service and token",
  { timeout: 30000 },
  async (t) => {
    const dir = await data(t);
    const port = await freePort();
    stopOnFinish(t, dir);

    const service = { data: dir, port };

    const results = await Promise.all([
      connectProcess(service),
      connectProcess(service),
      connectProcess(service),
    ]);

    const connections = results.map((r) => JSON.parse(r.stdout));
    assert.deepEqual(connections[0], connections[1]);
    assert.deepEqual(connections[0], connections[2]);

    const metadata = JSON.parse(
      await readFile(join(dir, "service.json"), "utf8"),
    );

    const pid = Number(await readFile(join(dir, "service.pid"), "utf8"));
    assert.equal(metadata.pid, pid);
    assert.equal(metadata.origin, connections[0].origin);
    const repeated = JSON.parse((await connectProcess(service)).stdout);
    assert.deepEqual(repeated, connections[0]);

    assert.equal(
      JSON.parse(await readFile(join(dir, "service.json"), "utf8")).pid,
      pid,
    );
  },
);

test(
  "concurrent relocating launchers follow the service that wins the data lease",
  { timeout: 30000 },
  async (t) => {
    const dir = await data(t);
    stopOnFinish(t, dir);
    const unrelated = await fake(t, (_req, res) => res.end("another app"));

    await writeFile(
      join(dir, "service.json"),
      JSON.stringify({ origin: unrelated }),
    );

    const first = await pausedConnect(t, dir, "first");
    // The second launcher must choose a different port before either child owns the lease.
    const reservation = createServer((_req, res) => res.end("another app"));

    t.onTestFinished(
      () => new Promise<void>((done) => reservation.close(() => done())),
    );

    await once(reservation.listen(first.port, "127.0.0.1"), "listening");
    const second = await pausedConnect(t, dir, "second");
    assert.notEqual(first.port, second.port);
    await new Promise<void>((done) => reservation.close(() => done()));

    await first.release();
    const winner = JSON.parse((await first.connection).stdout);

    await second.release();
    const follower = JSON.parse((await second.connection).stdout);
    assert.deepEqual(follower, winner);
  },
);
