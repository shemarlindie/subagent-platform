// Run the built mod with the SDK's Claude Code binary and an empty home.
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const home = mkdtempSync(join(tmpdir(), "pane-test-"));
const plugin = join(home, "plugin");

try {
  execFileSync(process.execPath, ["scripts/dev-mod.mjs", "--capture", plugin], {
    stdio: "inherit",
  });

  copyFileSync("tests/claude-code/pane.ts", join(plugin, "pane.test.ts"));
  copyFileSync("tests/claude-code/fixture.ts", join(plugin, "fixture.ts"));

  const cli =
    process.env.SUBAGENT_PLATFORM_CLAUDE_PATH ||
    resolve(
      `node_modules/@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/claude`,
    );

  const options = {
    cwd: home,
    env: {
      HOME: home,
      PATH: process.env.PATH,
      TMPDIR: home,
      CLAUDE_CODE_ENTRYPOINT: "subagent-platform",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    },
    stdio: "inherit",
  };

  const result = spawnSync(cli, ["--version"], options);

  if (result.status !== 0) {
    throw new Error(
      `Cannot run Claude Code at ${cli}. Run npm ci or set SUBAGENT_PLATFORM_CLAUDE_PATH to the CLI executable.`,
    );
  }

  execFileSync(cli, ["plugin", "test", plugin], options);

  // The kit lacks the host focus call used by Search. Drive the real fixture server.
  execFileSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "dev/panel/capture/index.ts",
      "--surface",
      "claude-code",
      "search",
      "--tree",
      "--dir",
      "test-results/claude-code",
    ],
    {
      stdio: "inherit",
      env: { ...process.env, SUBAGENT_PLATFORM_CLAUDE_PATH: cli },
    },
  );
} finally {
  rmSync(home, { recursive: true, force: true });
}
