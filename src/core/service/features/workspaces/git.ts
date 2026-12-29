import { execFile } from "node:child_process";
import { lstat, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

import { maxPathLength } from "../../../shared/filesystem/path-limit.ts";
import type { GitState } from "../../../shared/tasks/model.ts";
import { readRegularFile } from "../../platform/filesystem/regular-file.ts";

const exec = promisify(execFile);

/**
 * Turns off hooks and fsmonitor, which run programs from repository config.
 * The service runs Git unsandboxed and unprompted, and a folder copied with
 * its `.git` can carry that config.
 */
const SAFE_CONFIG = [
  "-c",
  "core.hooksPath=/dev/null",
  "-c",
  "core.fsmonitor=false",
];

/** Runs Git in `cwd`, optionally writing `input` to its standard input. */
export async function git(
  cwd: string,
  args: string[],
  env?: NodeJS.ProcessEnv,
  input?: string,
  timeoutMs?: number,
) {
  const run = exec("git", [...SAFE_CONFIG, "-C", cwd, ...args], {
    windowsHide: true,
    // Diffs are returned whole, however large.
    maxBuffer: 1024 * 1024 * 1024,
    ...(timeoutMs
      ? { timeout: timeoutMs, killSignal: "SIGKILL" as const }
      : {}),
    ...(env ? { env: { ...process.env, ...env } } : {}),
  });

  // If Git exits before reading stdin, trust its exit status and stderr.
  // Writes can fail with EPIPE, EOF on Windows or ENOTCONN on macOS.
  let stdinError: Error | undefined;

  run.child.stdin?.on("error", (error: NodeJS.ErrnoException) => {
    if (!["EPIPE", "ENOTCONN", "EOF"].includes(error.code ?? "")) {
      stdinError = error;
    }
  });

  // Closed even without input, so no command waits on it.
  run.child.stdin?.end(input ?? "");

  const { stdout } = await run;
  if (stdinError) throw stdinError;

  return stdout;
}

/**
 * Runs Git in `cwd` and returns its output as bytes, for content the caller
 * must check before decoding. Fails once the output passes `maxBytes`.
 */
export async function gitBytes(
  cwd: string,
  args: string[],
  maxBytes: number,
  timeoutMs: number,
) {
  const run = exec("git", [...SAFE_CONFIG, "-C", cwd, ...args], {
    windowsHide: true,
    encoding: "buffer",
    maxBuffer: maxBytes,
    timeout: timeoutMs,
    killSignal: "SIGKILL",
    // Optional locks would let a read refresh the user's index.
    env: { ...process.env, LC_ALL: "C", GIT_OPTIONAL_LOCKS: "0" },
  });

  run.child.stdin?.end();

  return (await run).stdout;
}

const ROOT_PROBE_TIMEOUT_MS = 5000;

/**
 * Bound the read-only Git probe without limiting worktree writes or snapshots.
 * Returns the root's real path, which compares equal to other real paths. Git
 * prints `C:/...` on Windows, where Node paths use backslashes.
 */
export async function gitRepositoryRoot(cwd: string) {
  try {
    return await realpath(
      (
        await git(
          cwd,
          ["rev-parse", "--show-toplevel"],
          // Keeps Git's messages readable by `gitWorkTreeRoot`.
          { LC_ALL: "C" },
          undefined,
          ROOT_PROBE_TIMEOUT_MS,
        )
      ).replace(/\r?\n$/, ""),
    );
  } catch (error) {
    throw probeError(error);
  }
}

function probeError(error: unknown) {
  return error instanceof Error && "killed" in error && error.killed
    ? new Error(
        `Git repository validation did not finish within ${ROOT_PROBE_TIMEOUT_MS / 1000} seconds. Please retry.`,
        { cause: error },
      )
    : error;
}

/** A linked worktree that Git for Windows made, opened from WSL. */
export class WindowsWorktreeError extends Error {}

/** Git stores one path per pointer. Ignore devices, symlinks and oversized files. */
export async function gitPointer(path: string) {
  const entry = await lstat(path, { bigint: true });

  const text = await readRegularFile(
    path,
    entry,
    4 * maxPathLength,
    "allow-parent-links",
  );

  return text?.replace(/\r?\n$/, "");
}

/** Whether the nearest `.git` is a file that points to a Windows drive. */
async function inWindowsWorktree(cwd: string) {
  for (let folder = cwd; ; folder = dirname(folder)) {
    try {
      const pointer = await gitPointer(join(folder, ".git"));

      return /^gitdir: [a-z]:/i.test(pointer ?? "");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") return false;
    }

    if (dirname(folder) === folder) return false;
  }
}

/**
 * The work tree containing `cwd`, or undefined only when Git reports that it
 * has none. Any other failure still throws, because a failed probe must never
 * downgrade a real repository to a plain folder. That includes a `.git` file
 * whose target is missing, which Git reports without the "(or any" wording.
 */
export async function gitWorkTreeRoot(cwd: string) {
  try {
    return await gitRepositoryRoot(cwd);
  } catch (error) {
    const stderr = String((error as { stderr?: unknown }).stderr);
    if (stderr.includes("not a git repository (or any")) return undefined;

    if (process.platform === "linux" && (await inWindowsWorktree(cwd))) {
      throw new WindowsWorktreeError(
        `${cwd} is a worktree that Git for Windows created, so Git for Linux can't open it. Use the main checkout, or a clone inside Linux.`,
        { cause: error },
      );
    }

    throw error;
  }
}

export const WORKTREE_NEEDS_GIT =
  "Worktrees need a Git repository with at least one commit.";

/** What Git can do for a folder: whether it has a work tree and a commit. */
export async function gitState(cwd: string): Promise<GitState> {
  if ((await gitWorkTreeRoot(cwd)) === undefined) return "none";

  try {
    await git(
      cwd,
      ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"],
      undefined,
      undefined,
      ROOT_PROBE_TIMEOUT_MS,
    );

    return "ready";
  } catch (error) {
    // With --quiet, Git reports only a missing commit by exiting with 1.
    if ((error as { code?: unknown }).code === 1) return "no_commits";
    throw probeError(error);
  }
}
