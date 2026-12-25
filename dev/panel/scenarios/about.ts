import type { AboutInfo } from "../../../src/core/shared/about/types.ts";
import type {
  ModelChoice,
  ProviderReadiness,
} from "../../../src/core/shared/providers/types.ts";
import { roles } from "../../../src/core/shared/tasks/model.ts";
import {
  previewClaudeWorker,
  previewSignedOut,
} from "./preview-claude-worker.ts";
import type { PreviewOptions } from "./tools.ts";

const previewCodexReadiness = {
  ready: true,
  details: {
    version: "0.172.0",
    minimum_version: "0.172.0",
    executable: "/opt/homebrew/Caskroom/codex/0.172.0/bin/codex",
  },
} satisfies ProviderReadiness;

/** Where a Windows computer runs the service. */
export type PreviewRuntime = "windows" | "wsl";

const previewRuntimes = {
  windows: {
    platform: "win32",
    arch: "x64",
    data_directory: "C:\\Users\\avery\\.local\\share\\subagent-platform",
  },
  wsl: {
    platform: "linux",
    arch: "x64",
    data_directory:
      "\\\\wsl.localhost\\Ubuntu\\home\\avery\\.local\\share\\subagent-platform",
    wsl_distro: "Ubuntu",
  },
} satisfies Record<PreviewRuntime, Partial<AboutInfo["runtime"]>>;

/** What the tools for choosing where the plugin runs return. */
export const previewRuntimeChoice = (
  runsIn: PreviewRuntime | undefined,
  chosen: unknown,
) => {
  // From inside a distro, only that one is offered.
  const distro = runsIn === "wsl" ? "Ubuntu" : null;
  const distros = distro ? [distro] : ["Ubuntu", "Debian"];

  return {
    app_get_runtime_choice: { distro, distros },
    app_set_runtime_choice: { distro: chosen, distros },
  };
};

export const codexReadiness = (signedOut?: boolean) =>
  signedOut
    ? previewSignedOut(previewCodexReadiness, "codex login")
    : previewCodexReadiness;

export const previewAbout = (
  options: PreviewOptions,
  repository: unknown,
): AboutInfo => ({
  build: {
    version: "0.2.0",
    built_at: "2026-11-08T09:30:00.000Z",
    commit: "d9f4c3a7b812e6a05df9d82b4ca9135e670abc12",
    dirty: true,
    sdks: [
      { name: "@anthropic-ai/claude-agent-sdk", version: "0.3.328" },
      { name: "@modelcontextprotocol/sdk", version: "1.32.2" },
      { name: "@modelcontextprotocol/ext-apps", version: "1.7.5" },
    ],
  },
  installation: "checkout",
  runtime: {
    node: "24.21.0",
    platform: "darwin",
    arch: "arm64",
    launcher: "stdio",
    data_directory: "/Users/avery/.local/share/subagent-platform",
    ...(options.runsIn && previewRuntimes[options.runsIn]),
  },
  providers: {
    claude: {
      displayName: "Claude",
      cliName: "Claude Code",
      readiness: previewClaudeWorker(options, repository).readiness,
      updateUrl: "https://code.claude.com/docs/en/setup#update-claude-code",
      recommended: { version: "2.1.352", behind: !!options.claudeUnavailable },
      upgrade: {
        installation: "Homebrew (stable)",
        command: "'/opt/homebrew/bin/brew' upgrade --cask claude-code",
        note: "Run in a terminal after delegated turns finish, then recheck.",
      },
    },
    codex: {
      displayName: "Codex",
      cliName: "Codex",
      readiness: codexReadiness(options.signedOut),
      updateUrl: "https://learn.chatgpt.com/docs/codex/cli",
      recommended: { version: "0.172.0", behind: false },
      upgrade: {
        installation: "Homebrew",
        command: "'/opt/homebrew/bin/brew' upgrade --cask codex",
        note: "Run in a terminal after delegated turns finish, then recheck.",
      },
    },
  },
});

const luna = {
  value: "gpt-6-luna",
  resolvedModel: "gpt-6-luna",
  displayName: "6 Luna",
  description: "Fixture model",
  supportsEffort: true,
  supportedEffortLevels: ["low"],
  resolvedEffort: "low",
} satisfies ModelChoice;

const astra = {
  ...luna,
  value: "gpt-6.3-astra",
  resolvedModel: "gpt-6.3-astra",
  displayName: "6.3 Astra",
  supportedEffortLevels: ["low", "medium", "high"],
  resolvedEffort: "medium",
  speeds: [
    { id: "fast", name: "Fast", description: "2x speed, increased usage" },
    {
      id: "ultrafast",
      name: "Ultrafast",
      description:
        "The fastest available responses for latency-sensitive work.",
    },
  ],
} satisfies ModelChoice;

/** Like the service, a read that omits the catalog lists no models. */
export const catalogRead = <T extends object>(
  catalog: unknown,
  workers: T[],
) =>
  catalog === "omit"
    ? workers.map((worker) => ({ ...worker, models: undefined }))
    : workers;

export const previewCodexWorker = {
  provider: "codex",
  profiles: [...roles],
  readiness: previewCodexReadiness,
  models: [{ ...luna, value: "default", displayName: "Default" }, luna, astra],
  capabilities: {
    interrupt: true,
    session_continue: true,
    interactive_input: true,
    cost_budget: false,
  },
};
