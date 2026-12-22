import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";

import {
  runStdioProxy,
  type StdioProxyOptions,
} from "../server/stdio-proxy.ts";
import { packagePath } from "../service/runtime.ts";
import { wslExecutableEnv } from "../service/service-process.ts";
import { requireDistroSetup } from "./distro-setup.ts";
import { parseDriveMounts, withoutWindowsFolders } from "./drive-mounts.ts";
import { readChosenDistro, runtimeChoicePath } from "./runtime-choice.ts";
import { proxyCommand, wslExecutable } from "./wsl-command.ts";

/**
 * Runs a host's proxy where the user chose. On Windows with a chosen WSL2
 * distro, this process only relays stdio to the same entry in Linux. A distro
 * that isn't ready never falls back to Windows. The proxy still answers MCP,
 * and its tools report the problem.
 */
export async function runHostProxy(
  entry: "stdio.js" | "claude-code-stdio.js",
  options: Omit<StdioProxyOptions, "paths" | "connect">,
) {
  if (process.env[wslExecutableEnv]) {
    const drives = parseDriveMounts(readFileSync("/proc/mounts", "utf8"));
    const { PATH = "", WSL_DISTRO_NAME: distro = "" } = process.env;
    process.env.PATH = withoutWindowsFolders(PATH, drives);

    return runStdioProxy({ ...options, paths: { distro, drives } });
  }

  if (process.platform !== "win32") return runStdioProxy(options);

  const entryPath = packagePath("dist", entry);
  let distro: string | undefined;

  try {
    distro = readChosenDistro();
    if (distro) await requireDistroSetup(distro, entryPath);
  } catch (error) {
    const unavailable = new Error(
      `${(error as Error).message} Then restart the app. To run on Windows instead, delete ${runtimeChoicePath()} and restart the app.`,
      { cause: error },
    );

    return runStdioProxy({
      ...options,
      connect: () => Promise.reject(unavailable),
    });
  }

  if (!distro) return runStdioProxy(options);

  const { args, env } = proxyCommand(distro, entryPath);

  // The distro's proxy reads and writes this process's own stdio, so it ends
  // when the host closes it.
  spawn(wslExecutable, args, { env, stdio: "inherit", windowsHide: true })
    .once("error", (error) => {
      console.error(`Could not run the proxy in ${distro}: ${error.message}`);
      process.exitCode = 1;
    })
    .once("exit", (code) => {
      process.exitCode = code === 0 ? 0 : 1;
    });
}
