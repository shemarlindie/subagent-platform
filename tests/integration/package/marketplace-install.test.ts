import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  mkdir,
  readdir,
  readFile,
  realpath,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { test, type TestContext } from "vitest";

import { testDirectory } from "../../support/helpers.ts";
import { claudeCli, codexCli } from "../../support/host-clis.ts";
import { extractPackage } from "../../support/packed-package.ts";
import {
  packagedService,
  serviceEnv,
  serviceOrigin,
  stopService,
  type Service,
} from "../../support/service.ts";

const exec = promisify(execFile);

/**
 * A published marketplace to install in place of the packed release, such as
 * owner/repo@v1.2.3. The release workflow sets it after publishing.
 */
const published = process.env.MARKETPLACE_SOURCE;

const id = "subagent-platform@shemarlindie";

/** The fields of a `codex mcp list --json` entry that this test reads. */
type McpServer = {
  name: string;
  transport: {
    command: string;
    args: string[];
    env: Record<string, string>;
    env_vars: string[];
    cwd: string;
  };
};

/** The fields of a `claude plugin list --json` entry that this test reads. */
type ClaudePlugin = {
  id: string;
  version: string;
  installPath: string;
  mcpServers: { subx: { command: string; args: string[] } };
};

/** Runs a host's server command against an isolated service and checks both versions. */
async function checkServer(
  service: Service,
  version: string,
  command: { command: string; args: string[]; cwd: string },
  env: Record<string, string>,
) {
  const client = new Client({ name: "marketplace-test", version: "1" });

  await client.connect(
    new StdioClientTransport({
      ...command,
      env: serviceEnv(service, env),
      stderr: "pipe",
    }),
  );

  try {
    assert.equal(client.getServerVersion()?.version, version);
    const { tools } = await client.listTools();
    assert.ok(tools.some((tool) => tool.name === "start_task"));

    const result = await client.callTool({
      name: "list_projects",
      arguments: {},
    });

    assert.ok(!result.isError, JSON.stringify(result.content));
  } finally {
    await client.close();
  }

  const health = await (
    await fetch(`${await serviceOrigin(service)}/health`)
  ).json();

  assert.equal(health.version, version);
  // The plugin's proxy started this service, so a later plugin update can
  // hand it over to the new version.
  assert.equal(health.launcher, "stdio");
}

/** An isolated home and service, with the marketplace to install from. */
async function setup(t: TestContext, host: "codex" | "claude-code") {
  const root = await realpath(await testDirectory(t, "marketplace-"));
  const home = join(root, "home");
  await mkdir(home);

  const service = await packagedService(join(root, "data"));
  t.onTestFinished(() => stopService(service).catch(() => {}));

  const source = published ?? (await extractPackage(root, host)).pkg;
  const { version } = JSON.parse(await readFile("package.json", "utf8"));

  return { root, home, service, source, version: version as string };
}

test.skipIf(codexCli.skip)(
  "installs from the marketplace and serves over Codex's MCP command",
  async (t) => {
    const { home, service, source, version } = await setup(t, "codex");

    const run = (...args: string[]) =>
      exec(codexCli.path, args, {
        env: { ...process.env, CODEX_HOME: home },
        maxBuffer: 16 * 1024 * 1024,
      });

    await run("plugin", "marketplace", "add", source);
    await run("plugin", "add", id);

    // Codex's own cache layout: plugins/cache/<marketplace>/<plugin>/<version>.
    const plugin = join(home, "plugins/cache/shemarlindie/subagent-platform");

    // A published source must be the checkout's version, which the checks below expect.
    assert.deepEqual(await readdir(plugin), [version]);

    const servers: McpServer[] = JSON.parse(
      (await run("mcp", "list", "--json")).stdout,
    );

    const server = servers.find((entry) => entry.name === "subx");

    assert.ok(server, JSON.stringify(servers));
    assert.equal(server.transport.env.PLUGIN_ROOT, join(plugin, version));
    assert.ok(server.transport.env_vars.includes("SUBAGENT_PLATFORM_DATA"));

    // Run the command Codex would.
    const { command, args, cwd, env } = server.transport;
    await checkServer(service, version, { command, args, cwd }, env);
  },
  120_000,
);

test.skipIf(claudeCli.skip)(
  "installs from the marketplace and connects subx in Claude Code",
  async (t) => {
    const { root, home, service, source, version } = await setup(
      t,
      "claude-code",
    );

    const run = async (...args: string[]) => {
      const { stdout } = await exec(claudeCli.path, args, {
        cwd: root,
        env: serviceEnv(service, { CLAUDE_CONFIG_DIR: home }),
      });

      return stdout;
    };

    // Claude Code connects a plugin's servers only in a trusted folder.
    await writeFile(
      join(home, ".claude.json"),
      JSON.stringify({
        projects: {
          [root.replaceAll("\\", "/")]: { hasTrustDialogAccepted: true },
        },
      }),
    );

    if (!published) await run("plugin", "validate", "--strict", source);
    await run("plugin", "marketplace", "add", source);
    await run("plugin", "install", id);

    const plugins: ClaudePlugin[] = JSON.parse(
      await run("plugin", "list", "--json"),
    );

    const installed = plugins.find((plugin) => plugin.id === id);

    assert.ok(installed, JSON.stringify(plugins));
    assert.equal(installed.version, version);

    // Run the command Claude Code would, which expands the plugin's folder.
    const { command, args } = installed.mcpServers.subx;
    const { installPath } = installed;

    await checkServer(
      service,
      version,
      {
        command,
        args: args.map((arg) =>
          arg.replace("${CLAUDE_PLUGIN_ROOT}", installPath),
        ),
        cwd: root,
      },
      { CLAUDE_PLUGIN_ROOT: installPath },
    );

    assert.match(
      await run("mcp", "list"),
      /^plugin:subagent-platform:subx: .*Connected$/m,
    );
  },
  120_000,
);
