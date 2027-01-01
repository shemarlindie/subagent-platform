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

/** Runs Git with standard input closed. */
export async function git(
  cwd: string,
  args: string[],
  timeoutMs?: number,
  env?: NodeJS.ProcessEnv,
) {
  const run = exec("git", [...SAFE_CONFIG, "-C", cwd, ...args], {
    windowsHide: true,
    maxBuffer: 1024 * 1024 * 1024,
    timeout: timeoutMs,
    killSignal: "SIGKILL",
    ...(env ? { env: { ...process.env, ...env } } : {}),
  });

  run.child.stdin?.end();

  return (await run).stdout;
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
          ROOT_PROBE_TIMEOUT_MS,
          // Keeps Git's messages readable by `gitWorkTreeRoot`.
          { LC_ALL: "C" },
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
  return (await gitWorkTreeRoot(cwd)) ? gitHeadState(cwd) : "none";
}

/**
 * The object name `revision` resolves to, or undefined when Git can't find it.
 * Any other failure throws.
 */
export async function resolveRevision(
  cwd: string,
  revision: string,
  timeoutMs?: number,
) {
  try {
    return (
      await git(
        cwd,
        ["rev-parse", "--verify", "--quiet", "--end-of-options", revision],
        timeoutMs,
      )
    ).trim();
  } catch (error) {
    // With --quiet, Git exits with 1 when the revision is missing.
    if ((error as { code?: unknown }).code === 1) return undefined;
    throw error;
  }
}

/** Check for a commit once the caller has located a Git work tree. */
export async function gitHeadState(
  cwd: string,
): Promise<"ready" | "no_commits"> {
  try {
    return (await resolveRevision(cwd, "HEAD^{commit}", ROOT_PROBE_TIMEOUT_MS))
      ? "ready"
      : "no_commits";
  } catch (error) {
    throw probeError(error);
  }
}

/** The commit a branch points to, or undefined when it doesn't exist. */
export const branchTip = (repository: string, branch: string) =>
  resolveRevision(repository, `refs/heads/${branch}`);
