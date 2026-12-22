import type { ProviderReadiness } from "../../../src/core/shared/providers/types.ts";
import { roles } from "../../../src/core/shared/tasks/model.ts";
import { claudeMetadataWithoutSandbox } from "../../../src/providers/claude/shared/metadata.ts";
import { previewCatalog } from "./preview-models.ts";
import type { PreviewOptions } from "./tools.ts";

const previewClaudeReady = {
  ready: true,
  details: {
    executable: "/opt/homebrew/Caskroom/claude-code/2.1.328/claude",
    version: "2.1.328",
    supported_versions: "2.1.324+",
  },
} satisfies ProviderReadiness;

/** A ready CLI, whose claude.ai sign-in ends in six days when `signInEnding`. */
export const previewClaudeReadiness = (
  signInEnding?: boolean,
): ProviderReadiness =>
  signInEnding
    ? {
        ...previewClaudeReady,
        credential_expires_at: new Date(
          Date.now() + 6 * 86_400_000,
        ).toISOString(),
      }
    : previewClaudeReady;

const versionPrefix = "Claude Code 2.1.200 at ";
const oldExecutable = "/opt/homebrew/Caskroom/claude-code/2.1.200/claude";

const upgradeAdvice =
  " is older than the supported 2.1.324+. Update it using its original installer (see https://code.claude.com/docs/en/setup), or set SUBAGENT_PLATFORM_CLAUDE_PATH to a supported copy.";

/** A located CLI that is older than the supported range. */
export const previewClaudeUnavailable = {
  ready: false,
  message: versionPrefix + oldExecutable + upgradeAdvice,
  message_parts: [versionPrefix, { code: oldExecutable }, upgradeAdvice],
  details: {
    problem: "too_old",
    executable: oldExecutable,
    version: "2.1.200",
    supported_versions: "2.1.324+",
  },
} satisfies ProviderReadiness;

/** The Claude worker the host options describe. */
export const previewClaudeWorker = (
  options: PreviewOptions,
  repository: unknown,
) => ({
  provider: "claude",
  profiles: [...roles],
  // The service skips model discovery while the CLI isn't ready.
  ...(options.claudeUnavailable
    ? { readiness: previewClaudeUnavailable }
    : {
        ...previewCatalog(options.managedPolicy?.claude, repository),
        readiness: previewClaudeReadiness(options.claudeSignInEnding),
      }),
  ...(options.claudeSandboxUnavailable && {
    metadata: claudeMetadataWithoutSandbox,
  }),
  capabilities: {
    cost_budget: true,
    interrupt: true,
    session_continue: true,
    interactive_input: true,
  },
});
