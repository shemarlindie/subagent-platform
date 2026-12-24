import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { providerAbout } from "../../../../core/service/features/providers/about.ts";
import type { ProviderReadiness } from "../../../../core/shared/providers/types.ts";
import { claudeMetadata } from "../../shared/metadata.ts";
import { claudeCliSupport } from "./executable.ts";
import { claudeEnvironment } from "./execution-environment.ts";
import { claudeUpgradeInfo } from "./upgrade.ts";

/**
 * The command that signs in, when Claude Code says no one is signed in. This is
 * advice only. Claude Code decides when a task starts, so an unreadable answer
 * reports nothing.
 */
async function claudeSignIn({ ready, details }: ProviderReadiness) {
  if (!ready || !details.executable) return undefined;
  let output: string;

  try {
    ({ stdout: output } = await promisify(execFile)(
      details.executable,
      ["auth", "status"],
      {
        env: claudeEnvironment(process.env),
        timeout: 5000,
        windowsHide: true,
      },
    ));
  } catch (error) {
    // Signed out, it prints the same JSON and exits with 1.
    output = (error as { stdout?: string }).stdout ?? "";
  }

  try {
    const { loggedIn } = JSON.parse(output) as { loggedIn?: unknown };

    return loggedIn === false
      ? { sign_in_command: "claude auth login" }
      : undefined;
  } catch {
    return undefined;
  }
}

/** What Settings shows about Claude Code, with how to sign in when signed out. */
export async function claudeAbout(
  readiness: ProviderReadiness,
  refresh: boolean,
) {
  const about = await providerAbout(
    {
      id: "claude",
      metadata: claudeMetadata,
      recommended: claudeCliSupport.paired,
      updateUrl: "https://code.claude.com/docs/en/setup#update-claude-code",
      upgrade: claudeUpgradeInfo,
    },
    readiness,
    refresh,
  );

  return { ...about, ...(await claudeSignIn(readiness)) };
}
