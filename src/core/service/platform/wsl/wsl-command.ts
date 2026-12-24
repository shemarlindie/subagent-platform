import { homedir } from "node:os";
import { win32 } from "node:path";

import { dataDirectory } from "../service/environment.ts";
import { packagePath } from "../service/runtime.ts";
import { wslExecutableEnv } from "../service/service-process.ts";
import { windowsDataEnv, windowsHomeEnv } from "./windows-folders.ts";

export const wslExecutable = win32.join(
  process.env.SystemRoot ?? "C:\\Windows",
  "System32\\wsl.exe",
);

/** The packaged entry a command uses, which WSL converts to its Linux path. */
const entryEnv = "SUBAGENT_PLATFORM_ENTRY";
const checkEnv = "SUBAGENT_PLATFORM_SETUP_CHECK";

/**
 * The only Windows variables that cross into the distro. Native settings,
 * credentials and CLI homes stay behind. `p` converts a path.
 */
const sharedVariables = [
  "SUBX_PANE_VERIFIER/u",
  "CLAUDE_CODE_SESSION_ID/u",
  "CLAUDE_PROJECT_DIR/up",
  `${checkEnv}/u`,
  `${entryEnv}/up`,
  `${wslExecutableEnv}/up`,
  `${windowsHomeEnv}/up`,
  `${windowsDataEnv}/up`,
].join(":");

/**
 * Runs a command through the user's login shell, which finds the Node and CLIs
 * their profile sets up. Profile output goes to stderr, away from MCP. The
 * command must work in any shell and contain no single quotes.
 */
const throughLoginShell = (command: string) =>
  `exec 3>&1 1>&2; exec "\${SHELL:-/bin/sh}" -lc 'exec ${command} >&3 3>&-'`;

/** Prints what the plugin needs in the distro, one `name=value` line each. */
const setupCheck = [
  'echo "kernel=$(uname -r)"',
  'echo "node=$(node --version 2>/dev/null)"',
  'echo "git=$(git --version 2>/dev/null)"',
  `[ -r "$${entryEnv}" ] && echo entry=yes`,
  "ls /proc/sys/fs/binfmt_misc 2>/dev/null | grep -q WSLInterop && echo interop=yes",
  "true",
].join("; ");

function wslCommand(distro: string, entry: string, command: string) {
  return {
    args: ["-d", distro, "--exec", "sh", "-c", throughLoginShell(command)],
    env: {
      ...process.env,
      [entryEnv]: entry,
      [wslExecutableEnv]: wslExecutable,
      [windowsHomeEnv]: homedir(),
      [windowsDataEnv]: dataDirectory(),
      WSLENV: sharedVariables,
      // Without this, wsl.exe writes its own messages in UTF-16.
      WSL_UTF8: "1",
    },
  };
}

/** The `wsl.exe` call that runs a proxy entry in the distro. */
export const proxyCommand = (distro: string, entry: string) =>
  wslCommand(distro, entry, `node --enable-source-maps "$${entryEnv}"`);

/** The `wsl.exe` call that checks the distro's setup. */
export function setupCheckCommand(distro: string) {
  const { args, env } = wslCommand(
    distro,
    packagePath("dist/start-service.js"),
    `sh -c "$${checkEnv}"`,
  );

  return { args, env: { ...env, [checkEnv]: setupCheck } };
}
