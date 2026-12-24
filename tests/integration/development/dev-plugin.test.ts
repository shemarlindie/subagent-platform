import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  copyFile,
  cp,
  mkdir,
  readdir,
  readFile,
  realpath,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";

import { describe, test, type TestContext } from "vitest";

import { isServiceVariable } from "../../../src/core/service/platform/service/environment.ts";
import {
  challengeHeader,
  healthProof,
} from "../../../src/core/service/platform/service/health-proof.ts";
import { locateClaudeCli } from "../../../src/providers/claude/service/configuration/executable.ts";
import { locateCodex } from "../../../src/providers/codex/service/configuration/executable.ts";
import { serveTestServer, testDirectory } from "../../support/helpers.ts";

const exec = promisify(execFile);

const codex =
  process.env.CODEX_BIN ||
  (await locateCodex(process.env, process.platform))?.path;

const located = await locateClaudeCli(process);

const claudeOverride =
  process.env.SUBAGENT_PLATFORM_CLAUDE_PATH ||
  ("problem" in located && process.platform === "win32"
    ? join(
        process.cwd(),
        "node_modules",
        `@anthropic-ai/claude-agent-sdk-win32-${process.arch}`,
        "claude.exe",
      )
    : undefined);

const claude = claudeOverride ?? ("path" in located ? located.path : undefined);

// Exercise the real packaging and CLI with a tiny build and isolated state.
async function fixture(t: TestContext) {
  const root = await realpath(await testDirectory(t, "dev-plugin-"));
  const checkout = join(root, "checkout");
  const data = join(root, "data");
  const codexHome = join(root, "codex-home");
  const claudeConfig = join(root, "claude-config");

  for (const directory of [data, codexHome, claudeConfig]) {
    await mkdir(directory);
  }

  for (const file of [
    "scripts/assemble-release.mjs",
    ".agents/plugins/marketplace.json",
    ".claude-plugin/marketplace.json",
    "README.md",
    "LICENSE",
  ]) {
    const target = join(checkout, file);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(file, target);
  }

  await cp("plugins", join(checkout, "plugins"), { recursive: true });

  for (const directory of ["migrations", "assets", "skills"]) {
    await mkdir(join(checkout, directory));
  }

  const { name, version } = JSON.parse(await readFile("package.json", "utf8"));

  await writeFile(
    join(checkout, "package.json"),
    JSON.stringify({
      name,
      version,
      type: "module",
      scripts: { build: "node build.mjs" },
    }),
  );

  await writeFile(
    join(checkout, "build.mjs"),
    `import { mkdirSync, rmSync, writeFileSync } from "node:fs";
if (process.env.BUILD_FAIL) process.exit(1);
rmSync("dist", { recursive: true, force: true });
mkdirSync("dist");
for (const file of ["main.js", "start-service.js", "stdio.js", "claude-code-stdio.js", "mod.js", "app.html", process.env.BUILD_ID]) {
  writeFileSync("dist/" + file, "");
}
`,
  );

  const env: NodeJS.ProcessEnv = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !isServiceVariable(key)),
    ),
    CODEX_HOME: codexHome,
    CLAUDE_CONFIG_DIR: claudeConfig,
    SUBAGENT_PLATFORM_CLAUDE_PATH: claudeOverride,
    SUBAGENT_PLATFORM_DATA: data,
  };

  return {
    data,
    run: (args: string, extra: Record<string, string> = {}) =>
      exec(
        process.execPath,
        [
          "--import",
          import.meta.resolve("tsx"),
          resolve("scripts/dev-plugin.mjs"),
          ...args.split(" "),
        ],
        {
          cwd: checkout,
          env: { ...env, ...extra },
        },
      ),
    codex: (...args: string[]) => exec(codex ?? "codex", args, { env }),
    claude: (...args: string[]) => exec(claude ?? "claude", args, { env }),
    installed: () =>
      readdir(
        join(codexHome, "plugins/cache/shemarlindie", name, version, "dist"),
      ),
  };
}

describe.skipIf(!codex)("dev plugin script", () => {
  test("updates a same-version build and uninstalls repeatedly", async (t) => {
    const { run, installed, codex } = await fixture(t);
    await run("install", { BUILD_ID: "old" });
    await run("update", { BUILD_ID: "new" });
    const files = await installed();
    assert.ok(files.includes("new"));
    assert.ok(!files.includes("old"));

    await run("uninstall");
    await run("uninstall");
    await assert.rejects(installed());
    const { stdout } = await codex("plugin", "marketplace", "list", "--json");
    assert.deepEqual(JSON.parse(stdout).marketplaces, []);
  });

  test("a failed build preserves the installation", async (t) => {
    const { run, installed } = await fixture(t);
    await run("install", { BUILD_ID: "old" });
    await assert.rejects(run("update", { BUILD_FAIL: "1" }));
    assert.ok((await installed()).includes("old"));
  });

  test("requires consent to stop a plugin service and leaves development services alone", async (t) => {
    const { data, run } = await fixture(t);
    const token = "dev-plugin-test-token-not-a-real-credential";
    let launcher = "stdio";
    let drains = 0;

    const server = createServer((req, res) => {
      res.setHeader("Content-Type", "application/json");

      if (req.url === "/health") {
        res.end(
          JSON.stringify({
            service: "subagent-platform",
            status: "ok",
            launcher,
            proof: healthProof(token, String(req.headers[challengeHeader])),
          }),
        );
      } else if (req.method === "POST" && req.url === "/api/service/drain") {
        assert.equal(req.headers.authorization, "Bearer " + token);
        drains++;

        res
          .writeHead(202)
          .end(JSON.stringify({ status: "draining", running: 0 }));
      } else {
        res.writeHead(404).end();
      }
    });

    const origin = await serveTestServer(t, server);

    await writeFile(
      join(data, "service.json"),
      JSON.stringify({
        origin,
        pid: process.pid,
        startedAt: "fixture",
      }),
    );

    await writeFile(join(data, "admin-token"), token);

    await run("uninstall");
    assert.equal(drains, 0);
    await run("uninstall --stop-service");
    assert.equal(drains, 1);

    launcher = "foreground";

    await assert.rejects(
      run("uninstall --stop-service"),
      /wasn't started by the plugin/,
    );

    assert.equal(drains, 1);
  });
});

test.skipIf(!claude)(
  "Claude Code updates a same-version build and uninstalls repeatedly",
  async (t) => {
    const { run, claude } = await fixture(t);
    const id = "subagent-platform@shemarlindie";

    const installed = async () =>
      (
        JSON.parse((await claude("plugin", "list", "--json")).stdout) as {
          id: string;
          readFromFolder?: string;
          installPath: string;
        }[]
      ).find((plugin) => plugin.id === id);

    const host = "--host claude-code";
    await run(`install ${host}`, { BUILD_ID: "old" });
    await run(`update ${host}`, { BUILD_ID: "new" });

    const plugin = await installed();
    assert.ok(plugin);

    // Claude Code reads a local marketplace's plugin from its folder.
    const files = await readdir(
      join(plugin.readFromFolder ?? plugin.installPath, "dist"),
    );

    assert.ok(files.includes("new"));
    assert.ok(!files.includes("old"));
    assert.ok(files.includes("claude-code-stdio.js"));
    assert.ok(files.includes("mod.js"));
    assert.ok(!files.includes("stdio.js"));

    await run(`uninstall ${host}`);
    await run(`uninstall ${host}`);
    assert.equal(await installed(), undefined);
  },
);
