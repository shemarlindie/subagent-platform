import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import { promisify } from "node:util";

import type { AccountInfo } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";

import {
  CachedRead,
  type CheckOptions,
} from "../../../../core/service/features/providers/cached-read.ts";
import { logError } from "../../../../core/service/platform/logging/logger.ts";
import { claudeEnvironment } from "./execution-environment.ts";

const execute = promisify(execFile);

const authStatus = z.object({
  loginExpiresAt: z.string().optional(),
  apiKeySource: z.string().optional(),
});

/**
 * Whether a session's account report clearly says there is nothing to sign in
 * with. `claude auth status` can't tell, as it misses a project's own key.
 */
export const isSignedOut = (account: AccountInfo | undefined) =>
  account?.apiProvider === "firstParty" &&
  account.tokenSource === "none" &&
  !account.apiKeySource;

/**
 * When the claude.ai sign-in ends, as an ISO 8601 instant. Undefined when
 * signed out, when an API key is used instead, or when it can't be read.
 */
async function readSignInEnd(executable: string) {
  try {
    const { stdout } = await execute(executable, ["auth", "status"], {
      // Outside any project, as the sign-in is the user's own.
      cwd: tmpdir(),
      env: claudeEnvironment(process.env),
      timeout: 10_000,
      windowsHide: true,
    });

    const { loginExpiresAt, apiKeySource } = authStatus.parse(
      JSON.parse(stdout),
    );

    return apiKeySource ? undefined : loginExpiresAt;
  } catch (error) {
    // Signed out exits with 1.
    if ((error as { code?: unknown }).code !== 1) {
      logError("provider.sign_in_end_failed", error);
    }

    return undefined;
  }
}

/** Keeps the sign-in's end for five minutes. A start or recheck reads it again. */
export class ClaudeSignInEnd {
  private cache = new CachedRead<string | undefined>({});

  constructor(private read = readSignInEnd) {}

  get(executable: string, { refresh, retryFailed }: CheckOptions) {
    return this.cache.get(
      () => this.read(executable),
      { refresh: refresh || retryFailed },
      [executable],
    );
  }
}
