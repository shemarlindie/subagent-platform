// Run both desktop checks against the same built mod and Claude Code CLI.
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// Capture reads the override at import time. Use the same CLI for both checks.
process.env.SUBAGENT_PLATFORM_CLAUDE_PATH ||= resolve(
  `node_modules/@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/claude`,
);

const cli = process.env.SUBAGENT_PLATFORM_CLAUDE_PATH;
const bundle = "dist/mod.js";
const home = mkdtempSync(join(tmpdir(), "pane-test-"));
const plugin = join(home, "plugin");

try {
  execFileSync(
    process.execPath,
    ["scripts/dev-mod.mjs", "--capture", plugin, bundle],
    { stdio: "inherit" },
  );

  copyFileSync("tests/claude-code/pane.ts", join(plugin, "pane.test.ts"));
  copyFileSync("tests/claude-code/fixture.ts", join(plugin, "fixture.ts"));

  const result = spawnSync(cli, ["plugin", "test", plugin], {
    cwd: home,
    env: {
      HOME: home,
      PATH: process.env.PATH,
      TMPDIR: home,
      CLAUDE_CODE_ENTRYPOINT: "subagent-platform",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    },
    stdio: "inherit",
  });

  if (result.error) {
    throw new Error(
      `Cannot run Claude Code at ${cli}. Run npm ci or set SUBAGENT_PLATFORM_CLAUDE_PATH to the CLI executable.`,
      { cause: result.error },
    );
  }

  if (result.status !== 0) throw new Error("Claude Code pane tests failed.");
} finally {
  rmSync(home, { recursive: true, force: true });
}

// The test kit lacks ui.focus, so run Search through the fixture server.
const { captureClaudeCode } =
  await import("../dev/claude-code/capture/index.ts");

await captureClaudeCode(
  { values: { tree: true, dir: "test-results/claude-code" }, steps: [] },
  "search",
  bundle,
);
