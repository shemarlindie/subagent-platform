import { spawn } from "node:child_process";

import {
  runStdioProxy,
  type StdioProxyOptions,
} from "../server/stdio-proxy.ts";
import { packagePath } from "../service/runtime.ts";
import { requireDistroSetup } from "./distro-setup.ts";
import { withoutWindowsFolders } from "./drive-mounts.ts";
import { readChosenDistro, runtimeChoicePath } from "./runtime-choice.ts";
import { runtimeTools } from "./runtime-tools.ts";
import { wslPaths } from "./windows-host.ts";
import { proxyCommand, wslExecutable } from "./wsl-command.ts";

/**
 * Runs a host's proxy where the user chose. On Windows with a chosen WSL2
 * distro, this process only relays stdio to the same entry in Linux. A distro
 * that isn't ready never falls back to Windows. The proxy still answers MCP,
 * and its tools report the problem.
 */
export async function runHostProxy(
  entry: "stdio.js" | "claude-code-stdio.js",
  host: Pick<StdioProxyOptions, "host" | "name" | "extend">,
) {
  const entryPath = packagePath("dist", entry);
  const paths = wslPaths();

  if (paths) {
    process.env.PATH = withoutWindowsFolders(
      process.env.PATH ?? "",
      paths.drives,
    );

    return runStdioProxy({
      ...host,
      paths,
      ownTools: runtimeTools(entryPath),
    });
  }

  if (process.platform !== "win32") return runStdioProxy(host);

  const options = { ...host, ownTools: runtimeTools(entryPath) };
  let distro: string | undefined;

  try {
    distro = readChosenDistro();
    if (distro) await requireDistroSetup(distro, entryPath);
  } catch (error) {
    const unavailable = new Error(
      `${(error as Error).message} Restart the app to try again. To run on Windows instead, delete ${runtimeChoicePath()} and restart the app.`,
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
