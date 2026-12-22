import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { claudeEnvironment } from "./execution-environment.ts";

/**
 * Whether Claude Code says no one is signed in. This is advice only. Claude
 * Code decides when a task starts, so an unreadable answer reports nothing.
 */
export async function claudeSignedOut(executable: string) {
  let output: string;

  try {
    ({ stdout: output } = await promisify(execFile)(
      executable,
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
    return (JSON.parse(output) as { loggedIn?: unknown }).loggedIn === false;
  } catch {
    return false;
  }
}
