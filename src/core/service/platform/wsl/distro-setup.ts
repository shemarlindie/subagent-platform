import { execFile, type ExecFileException } from "node:child_process";
import { promisify } from "node:util";

import { minimumNode } from "../service/runtime.ts";
import { setupCheckCommand, wslExecutable } from "./wsl-command.ts";

/**
 * Starting WSL from cold took 6 s on a fast PC, and Codex gives a plugin 10 s
 * to start by default.
 */
const setupTimeout = 8000;

/** What stops the plugin from running in the distro, read from the setup check. */
export function setupProblem(distro: string, output: string) {
  const found = new Map(
    output.split(/\r?\n/).map((line) => {
      const [name = "", ...value] = line.split("=");

      return [name, value.join("=")];
    }),
  );

  // WSL1 reports an older kernel whose name capitalizes Microsoft.
  if (!found.get("kernel")?.includes("microsoft")) {
    return `${distro} is not a WSL2 distro. Convert it with: wsl --set-version "${distro}" 2`;
  }

  if (!found.has("interop")) {
    return `${distro} can't run Windows programs, which starting the service needs. Turn on interop in /etc/wsl.conf.`;
  }

  if (!found.has("entry")) {
    return `${distro} can't read the plugin's folder on Windows. Turn on automount in /etc/wsl.conf.`;
  }

  const node = found.get("node");

  if (!node) {
    return `Node.js was not found in ${distro}. Install Node.js ${minimumNode} or later for Linux.`;
  }

  const major = Number(node.match(/^v(\d+)/)?.[1]);

  // An unreadable version is not a number, which no comparison accepts.
  if (!(major >= minimumNode)) {
    return `${distro} has Node.js ${node}. Install Node.js ${minimumNode} or later for Linux.`;
  }

  if (!found.get("git")) {
    return `Git was not found in ${distro}. Install it for Linux.`;
  }

  return undefined;
}

/** Throws with the problem and its fix when the plugin can't run in the distro. */
export async function requireDistroSetup(distro: string) {
  const { args, env } = setupCheckCommand(distro);
  let output: string;

  try {
    ({ stdout: output } = await promisify(execFile)(wslExecutable, args, {
      env,
      timeout: setupTimeout,
      windowsHide: true,
    }));
  } catch (error) {
    const { killed, stdout, stderr, code } = error as ExecFileException;

    const reason = killed
      ? `It did not answer within ${setupTimeout / 1000} s.`
      : // wsl.exe prints its own errors to stdout.
        (stdout || stderr || String(code)).trim().split(/\r?\n/)[0];

    throw new Error(`WSL could not start ${distro}. ${reason}`, {
      cause: error,
    });
  }

  const problem = setupProblem(distro, output);
  if (problem) throw new Error(problem);
}
