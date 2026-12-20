import type { ProviderReadiness } from "../../../src/core/shared/providers/types.ts";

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
