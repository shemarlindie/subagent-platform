// Run pane checks against the same built mod and Claude Code CLI.
import { spawnSync } from "node:child_process";
import { copyFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { withTempDir } from "../dev/panel/capture/capture-cleanup.ts";

// Capture reads the override at import time.
process.env.SUBAGENT_PLATFORM_CLAUDE_PATH ||= resolve(
  `node_modules/@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/claude`,
);

const { cli, prepareFixturePlugin, withSession } =
  await import("../dev/claude-code/capture/session.ts");

const bundle = "dist/mod.js";

await withTempDir("pane-test-", async (home) => {
  const { plugin, env } = await prepareFixturePlugin(home, bundle);

  copyFileSync("tests/claude-code/pane.ts", join(plugin, "pane.test.ts"));
  copyFileSync("tests/claude-code/fixture.ts", join(plugin, "fixture.ts"));

  const result = spawnSync(cli, ["plugin", "test", plugin], {
    cwd: home,
    env,
    stdio: "inherit",
  });

  if (result.error) {
    throw new Error(
      `Cannot run Claude Code at ${cli}. Run npm ci or set SUBAGENT_PLATFORM_CLAUDE_PATH to the CLI executable.`,
      { cause: result.error },
    );
  }

  if (result.status !== 0) throw new Error("Claude Code pane tests failed.");
});

// The test kit lacks ui.focus, so run Search through the fixture server.
const { captureClaudeCode } =
  await import("../dev/claude-code/capture/index.ts");

await captureClaudeCode(
  { values: { tree: true, dir: "test-results/claude-code" }, steps: [] },
  "search",
  bundle,
);

const { checkConversationScroll, checkDesktopScroll } =
  await import("../tests/claude-code/scroll.ts");

await withSession("light", bundle, checkConversationScroll, {
  task: "preview-conversation",
});

console.log("Conversation scroll passed");

if (process.argv.includes("--desktop")) await checkDesktopScroll(bundle);
