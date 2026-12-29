import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { dataDirectory, setting } from "./environment.ts";
import { challengeHeader, newChallenge, provesToken } from "./health-proof.ts";
import {
  handoff,
  launcherEnv,
  serviceIdentity,
  type RunningService,
} from "./identity.ts";
import { rotateStartupLog } from "./log-rotation.ts";
import { readServiceMetadata } from "./metadata.ts";
import { freeLoopbackPort, PortInUseError } from "./port.ts";
import { ensureDataDirectory } from "./private-storage.ts";
import { isProcessRunning } from "./process-info.ts";
import { defaultPort } from "./runtime.ts";
import {
  connectionFailure,
  postServiceApi,
  type ServiceConnection,
} from "./service-client.ts";
import { startService } from "./service-process.ts";
import { adminTokenPath, storedToken } from "./token.ts";

/** A service that is starting or stopping, which the launcher waits for. */
class ServiceTransitionError extends Error {}

/** How long to wait for a replaced service that can't serve this launcher to exit. */
const replacementTimeout = 11 * 60 * 1000;

/** How many services one connection attempt may start, when earlier ones exit. */
const maxLaunches = 3;
const startupTimeout = 15_000;

function loopbackUrl(origin: string) {
  const url = new URL(origin);

  if (
    url.protocol !== "http:" ||
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      "Local stdio proxy requires a plain loopback HTTP service origin",
    );
  }

  return url;
}

/** Probe the listener without sending credentials until it proves it has the token. */
async function probe(data: string, url: URL) {
  const { origin } = url;

  const foreign = (cause?: unknown) =>
    new PortInUseError(Number(url.port || 80), { cause });

  const dropped = (cause: unknown) =>
    new ServiceTransitionError("The service dropped the connection", { cause });

  const challenge = newChallenge();
  const signal = AbortSignal.timeout(1000);
  let response: Response;

  try {
    response = await fetch(`${origin}/health`, {
      headers: { [challengeHeader]: challenge },
      signal,
      redirect: "error",
    });
  } catch (error) {
    signal.throwIfAborted();
    const failure = connectionFailure(error);
    if (failure === "refused") throw error;
    if (failure === "dropped") throw dropped(error);

    throw foreign(error);
  }

  const health = await response.json().catch((error: unknown) => {
    signal.throwIfAborted();
    if (error instanceof SyntaxError) throw foreign(error);
    // An interrupted response, like a dropped socket, can come from our own service.
    throw dropped(error);
  });

  if (health?.service !== "subagent-platform") throw foreign();

  const token = setting("TOKEN") ?? storedToken(adminTokenPath(data));

  if (!token || !provesToken(token, challenge, health.proof)) throw foreign();

  const metadata = readServiceMetadata(data, origin);
  const windowsData = metadata?.windowsData;

  if (windowsData !== serviceIdentity().windowsData) {
    throw new Error(
      `The plugin is already running in this WSL distro for apps on ${windowsData ? `Windows that keep their data in ${windowsData}` : "Linux"}. Close Codex and Claude Code there, then try again.`,
    );
  }

  if (
    ["starting", "stopping"].includes(health.status) &&
    response.status === 503
  ) {
    throw new ServiceTransitionError(`The service is ${health.status}`);
  }

  if (!response.ok) {
    throw new Error(
      `The Subagent Platform service at ${origin} reported ${response.status}; inspect ${join(data, "service.log")}`,
    );
  }

  const found = { origin, token };

  const auth = await postServiceApi(
    found,
    "tools/list_projects",
    {},
    { timeout: 1000 },
  );

  await auth.body?.cancel();

  if (!auth.ok) {
    throw new Error(
      "Service token or protocol mismatch; inspect data/URL overrides",
    );
  }

  return { found, health, metadata };
}

/** Waits for the service with this process ID to leave the origin. */
async function waitForExit(data: string, origin: string, pid?: number) {
  const deadline = Date.now() + replacementTimeout;

  while (Date.now() < deadline) {
    // Another launcher's replacement can take the port between two checks.
    const latest = readServiceMetadata(data)?.pid;
    if (pid && latest && latest !== pid) return;

    try {
      const response = await fetch(`${origin}/health`, {
        signal: AbortSignal.timeout(1000),
        redirect: "error",
      });

      await response.body?.cancel();
    } catch (error) {
      if (connectionFailure(error) === "refused") return;
    }

    await delay(500);
  }

  throw new Error(
    `The previous Subagent Platform service at ${origin} did not exit after finishing its turns. Inspect ${join(data, "service.log")}.`,
  );
}

/** Apply the handoff policy to every listener we find, including after a retry. */
async function tryService(
  data: string,
  url: URL,
  explicit: boolean,
): Promise<ServiceConnection | undefined> {
  const { found, health, metadata } = await probe(data, url);

  const root = metadata?.installRoot;

  const running: RunningService = {
    version: health.version,
    apiVersion: health.apiVersion,
    // An explicit URL names a service to use, never one to replace.
    launcher: explicit ? "foreground" : health.launcher,
    installed: !root || existsSync(root),
  };

  const decision = handoff(running, serviceIdentity(), found.origin);

  if (decision.action === "refuse") throw new Error(decision.message);

  if (decision.action === "use") return found;

  // An older or uninstalled plugin service hands over once its turns end.
  const drain = await postServiceApi(
    found,
    "service/drain",
    {},
    { timeout: 5000 },
  );

  if (!drain.ok) {
    await drain.body?.cancel();
    throw new Error(
      `The previous Subagent Platform service at ${found.origin} refused to hand over (${drain.status}); stop it and try again.`,
    );
  }

  // An idle service closes its listener immediately after answering the drain.
  const draining = () => waitForExit(data, found.origin, metadata?.pid);

  if (decision.forward) {
    if ((await drain.json()).running > 0) return { ...found, draining };
  } else {
    await drain.body?.cancel();
  }

  await draining();

  return undefined;
}

/** Whether no live process holds the service lease on the data directory. */
function leaseReleased(data: string) {
  try {
    return !isProcessRunning(
      Number(readFileSync(join(data, "service.pid"), "utf8")),
    );
  } catch {
    return true;
  }
}

function launch(data: string, url: URL, onError: (error: Error) => void) {
  ensureDataDirectory(data);
  rotateStartupLog(join(data, "service.log"), () => leaseReleased(data));

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SUBAGENT_PLATFORM_DATA: data,
    PORT: url.port || "80",
    SUBAGENT_PLATFORM_ORIGIN: url.origin,
    [launcherEnv]: "stdio",
  };

  // Resolve relative roots before the child changes its working directory.
  const roots = setting("ALLOWED_ROOTS");

  if (roots) {
    env.SUBAGENT_PLATFORM_ALLOWED_ROOTS = JSON.stringify(
      JSON.parse(roots).map((root: string) => resolve(root)),
    );
  }

  return startService({ data, env }, onError);
}

/** Only an unconfigured launcher can follow a service to another port. */
function targetAddress(data: string) {
  const explicit = setting("URL");

  const fixed =
    explicit ??
    setting("ORIGIN") ??
    (process.env.PORT ? `http://127.0.0.1:${process.env.PORT}` : undefined);

  return {
    explicit: Boolean(explicit),
    pinned: Boolean(fixed),
    discover: () => fixed ?? readServiceMetadata(data)?.origin,
  };
}

/** A failed probe can justify waiting, starting locally or moving off a busy port. */
function afterFailure(
  error: unknown,
  target: ReturnType<typeof targetAddress>,
  first: boolean,
) {
  const failure = connectionFailure(error);

  if (error instanceof ServiceTransitionError) return "wait";

  if (failure === "refused" && !target.explicit) return "launch";
  if (error instanceof PortInUseError && !target.pinned) return "relocate";

  // During startup the listener may briefly disappear or miss a probe.
  if (
    !first &&
    (failure === "refused" || (error as Error).name === "TimeoutError")
  ) {
    return "wait";
  }

  throw error;
}

/** Find or start the service, following the winning launcher's published origin. */
export async function connectService(): Promise<ServiceConnection> {
  const data = dataDirectory();
  const target = targetAddress(data);
  let discoveredOrigin = target.discover();
  let url = loopbackUrl(discoveredOrigin ?? `http://127.0.0.1:${defaultPort}`);

  let spawnError: Error | undefined;
  let launches = 0;
  let lastExited = () => true;
  let deadline = Date.now() + startupTimeout;
  let last: unknown;

  for (let attempt = 0; Date.now() < deadline; attempt++) {
    const first = attempt === 0;

    if (!first) {
      await delay(100);
      if (spawnError) throw spawnError;

      // Follow a concurrent winner without restoring the address we moved off.
      const next = target.discover();

      if (next && next !== discoveredOrigin) {
        url = loopbackUrl(next);
        discoveredOrigin = next;
      }
    }

    try {
      const connection = await tryService(data, url, target.explicit);
      if (connection) return connection;

      // A drain can outlast the startup window. Give its replacement a full one.
      if (launches >= maxLaunches) break;
      deadline = Date.now() + startupTimeout;
    } catch (error) {
      last = error;
      const action = afterFailure(error, target, first);

      if (action === "wait" || launches >= maxLaunches || !lastExited()) {
        continue;
      }

      // A service may still hold the lease while stopping or moving to a new port.
      if ((!first || action === "relocate") && !leaseReleased(data)) continue;

      if (action === "relocate") {
        const port = await freeLoopbackPort(defaultPort, Number(url.port));
        url = new URL(`http://127.0.0.1:${port}`);
      }
    }

    launches++;

    lastExited = launch(data, url, (error) => {
      spawnError = error;
    });
  }

  throw new Error(
    `Service startup failed. Inspect ${join(data, "service.log")}: ${String(last)}`,
  );
}
