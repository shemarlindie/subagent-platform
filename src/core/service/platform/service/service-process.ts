import { spawn } from "node:child_process";
import { once } from "node:events";
import { closeSync, openSync } from "node:fs";
import { join } from "node:path";
import { text } from "node:stream/consumers";

import { isProcessRunning } from "./process-info.ts";
import { packagePath } from "./runtime.ts";

/** What the starter entry reads as JSON from stdin. */
export type StartRequest = { data: string; env: NodeJS.ProcessEnv };

/**
 * Names the Linux path of `wsl.exe` when a Windows host runs this proxy inside
 * a WSL distro.
 */
export const wslExecutableEnv = "SUBAGENT_PLATFORM_WSL_EXE";

/**
 * Starts Windows programs through the whole distro's socket, which WSL always
 * creates. By default they go through their session, so they can close with the
 * app behind it, and new ones hang after that.
 */
const distroInterop = { WSL_INTEROP: "/run/WSL/1_interop" };

/** Ends before the launcher stops waiting, so its error is reported. */
const starterTimeout = 10_000;

/** Spawns the packaged service detached, logging to its data directory. */
export function spawnService({ data, env }: StartRequest) {
  const log = openSync(join(data, "service.log"), "a", 0o600);

  const child = spawn(
    process.execPath,
    ["--enable-source-maps", packagePath("dist/main.js")],
    {
      // Windows cannot delete a running process's working directory, so the
      // service runs in its data directory and updates can remove the package.
      cwd: data,
      detached: true,
      windowsHide: true,
      stdio: ["ignore", log, log],
      env,
    },
  );

  child.unref();
  closeSync(log);

  return child;
}

/**
 * Starts the service from a WSL session of its own and returns its process ID.
 * WSL stops the distro soon after the session that started a detached process
 * is killed, which happens to the proxy's session when its host is killed. A
 * session that ends cleanly leaves the service running.
 */
async function spawnInWslSession(wsl: string, { data, env }: StartRequest) {
  const starter = spawn(
    wsl,
    [
      "-d",
      process.env.WSL_DISTRO_NAME ?? "",
      "--exec",
      process.execPath,
      packagePath("dist/start-service.js"),
    ],
    {
      env: { ...process.env, ...distroInterop },
      timeout: starterTimeout,
    },
  );

  // Other users can read a command line, so the environment goes over stdin.
  // The exit code reports a starter that closes stdin early.
  starter.stdin.on("error", () => {});

  starter.stdin.end(
    JSON.stringify({ data, env: { ...env, ...distroInterop } }),
  );

  const [output, errors, [code]] = await Promise.all([
    text(starter.stdout),
    text(starter.stderr),
    once(starter, "exit"),
  ]);

  const pid = Number(output);

  if (code !== 0 || !(pid > 0)) {
    throw new Error(
      `WSL could not start the Subagent Platform service (${code === null ? "it timed out" : `exit code ${code}`}): ${(errors || output).trim()}`,
    );
  }

  return pid;
}

/** Starts the service and returns a check for whether that process has exited. */
export function startService(
  request: StartRequest,
  onError: (error: Error) => void,
) {
  const wsl = process.env[wslExecutableEnv];

  if (wsl) {
    let pid: number | undefined;

    spawnInWslSession(wsl, request).then((started) => {
      pid = started;
    }, onError);

    return () => pid !== undefined && !isProcessRunning(pid);
  }

  const child = spawnService(request).on("error", onError);

  return () => child.exitCode !== null || child.signalCode !== null;
}
