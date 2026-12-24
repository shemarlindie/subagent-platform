import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { query } from "@anthropic-ai/claude-agent-sdk";
import { test, vi } from "vitest";

import { readyClaudeCli } from "../../../../../tests/support/claude-cli.ts";
import { parity, runWithPolicy } from "./claude-test-harness.ts";
import { ClaudeAgentProvider } from "./provider.ts";

test("default settings leave the sandbox and tools to the user's configuration and route prompts to the approver", async () => {
  vi.stubEnv("USER_TOOLCHAIN_HOME", "/synthetic/toolchain");
  vi.stubEnv("SUBAGENT_PLATFORM_TOKEN", "synthetic-service-token");
  vi.stubEnv("OPENAI_API_KEY", "synthetic-app-key");
  const { c, options, check, decide, asked } = await runWithPolicy(parity);

  assert.deepEqual(options.sandbox, {
    filesystem: { denyWrite: [c.attachments, c.visuals.published] },
  });

  assert.equal(options.managedSettings, undefined);
  assert.deepEqual(options.tools, { type: "preset", preset: "claude_code" });
  assert.deepEqual(options.disallowedTools, ["Artifact"]);
  assert.ok(options.env);
  assert.equal(options.env.USER_TOOLCHAIN_HOME, "/synthetic/toolchain");

  for (const name of ["SUBAGENT_PLATFORM_TOKEN", "OPENAI_API_KEY"]) {
    assert.equal(options.env[name], undefined, name);
  }

  for (const [tool, input] of [
    ["WebFetch", { url: "https://example.com" }],
    ["Agent", { prompt: "Look" }],
    ["NotebookEdit", { notebook_path: join(tmpdir(), "x.ipynb") }],
    ["Read", { file_path: join(tmpdir(), "outside") }],
  ] as const) {
    assert.equal(await check(tool, input), undefined, tool);
    assert.equal(await decide(tool, input), "allow", tool);
  }

  assert.deepEqual(asked, ["WebFetch", "Agent", "NotebookEdit", "Read"]);
});

test("a required sandbox stays required, so Claude Code refuses the turn where it can't run", async () => {
  const sandboxed = await runWithPolicy({ ...parity, sandbox: true });

  assert.deepEqual(sandboxed.options.sandbox, {
    enabled: true,
    failIfUnavailable: true,
    filesystem: {
      denyWrite: [sandboxed.c.attachments, sandboxed.c.visuals.published],
    },
  });
});

test("only Claude Code's sandbox refusal turns the switch off, until the check expires or is refreshed", async (t) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  t.onTestFinished(() => void vi.useRealTimers());
  let answer: () => object[] = () => [];
  const options: unknown[] = [];

  const launch = vi.fn((input: { options: { sandbox?: object } }) => {
    options.push(input.options.sandbox);

    return {
      async *[Symbol.asyncIterator]() {
        yield* answer();
      },
      close: () => {},
    };
  });

  const provider = new ClaudeAgentProvider(
    launch as unknown as typeof query,
    readyClaudeCli,
  );

  const unavailable = async (refresh = false) => {
    await provider.updateMetadata(refresh);

    return !!provider.metadata.nativePermissions?.sandbox?.unavailable;
  };

  const refused = (startup_failure_reason: string) => () => [
    { type: "result", startup_failure_reason },
  ];

  assert.equal(await unavailable(), false, "started");

  assert.deepEqual(options, [{ enabled: true, failIfUnavailable: true }]);

  answer = refused("sandbox_required_unavailable");
  assert.equal(await unavailable(), false, "reused");
  assert.equal(await unavailable(true), true, "refreshed");

  answer = refused("config_file_invalid");
  assert.equal(await unavailable(), true, "reused");
  vi.advanceTimersByTime(5 * 60_000);
  assert.equal(await unavailable(), false, "another refusal");

  answer = refused("sandbox_required_unavailable");
  assert.equal(await unavailable(true), true, "refreshed");

  answer = () => {
    throw new Error("Claude Code didn't start");
  };

  assert.equal(await unavailable(true), false, "failed check");
  assert.equal(launch.mock.calls.length, 5);
});

test("subagents can be turned off", async () => {
  const noSubagents = await runWithPolicy({ ...parity, subagents: false });

  assert.deepEqual(noSubagents.options.disallowedTools, [
    "Artifact",
    "Agent",
    "Task",
  ]);
});

test("settings choose whether sessions load Claude Code settings and their MCP servers", async () => {
  const loaded = await runWithPolicy(parity);
  assert.deepEqual(loaded.options.settingSources, ["user", "project", "local"]);
  assert.equal(loaded.options.strictMcpConfig, undefined);

  // Without settings, servers from other MCP configuration stay out too.
  const noSettings = await runWithPolicy({
    ...parity,
    claude_code_settings: false,
  });

  assert.deepEqual(noSettings.options.settingSources, []);
  assert.equal(noSettings.options.strictMcpConfig, true);

  const noUserMcp = await runWithPolicy({ ...parity, user_mcp: false });

  assert.deepEqual(noUserMcp.options.settingSources, [
    "user",
    "project",
    "local",
  ]);

  assert.equal(noUserMcp.options.strictMcpConfig, true);
});
