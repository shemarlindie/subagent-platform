import {
  resolveSettings,
  type AccountInfo,
  type ModelInfo,
  type SDKControlInitializeResponse,
} from "@anthropic-ai/claude-agent-sdk";

import { logError } from "../../../../core/service/platform/logging/logger.ts";
import type { SpeedChoice } from "../../../../core/shared/providers/types.ts";

/** The speed ID for Claude Code's fast mode. */
export const FAST_SPEED = "fast";

const fastSpeed = ({ subscriptionType }: Partial<AccountInfo> = {}) =>
  ({
    id: FAST_SPEED,
    name: "Fast",
    description: `Up to 2.5x speed, ${subscriptionType ? "billed to usage credits" : "at a higher price per token"}`,
    switchNote: "Turning it on mid-conversation costs extra.",
  }) satisfies SpeedChoice;

/**
 * Fast mode, when the account can use it. Claude Code names what blocks it
 * only to a session that asks for fast mode.
 */
export const accountFastSpeed = ({
  account,
  fast_mode_disabled_reason: blocked,
}: Pick<
  SDKControlInitializeResponse,
  "account" | "fast_mode_disabled_reason"
>) => (blocked ? undefined : fastSpeed(account));

/**
 * Whether a model runs in fast mode. Claude Code 2.1.357 still lists Opus 4.8,
 * whose fast mode the API no longer accepts.
 */
export const supportsFastMode = ({
  supportsFastMode,
  resolvedModel,
}: ModelInfo) =>
  supportsFastMode && !resolvedModel?.startsWith("claude-opus-4-8");

/**
 * Whether the user's own settings turn fast mode on for new sessions. SDK
 * sessions ignore that setting, so tasks read it and ask for fast mode.
 */
export async function savedFastMode(
  settingsFiles: boolean,
  cwd: string,
  resolve = resolveSettings,
) {
  if (!settingsFiles) return false;

  try {
    const { effective } = await resolve({
      cwd,
      settingSources: ["user", "project", "local"],
    });

    return !!effective.fastMode && !effective.fastModePerSessionOptIn;
  } catch (error) {
    logError("provider.fast_mode_read_failed", error);

    return false;
  }
}
