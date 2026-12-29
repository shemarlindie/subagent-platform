import { createHash } from "node:crypto";
import { readdir, realpath, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

import type { RunContext } from "../../../../core/service/features/providers/types.ts";
import { entryAt } from "../../../../core/service/platform/filesystem/entry-at.ts";
import { pathSymlinks } from "../../../../core/service/platform/filesystem/path-symlinks.ts";
import type {
  SessionDeletionResource,
  SessionDeletionStatus,
} from "../../../../core/shared/providers/types.ts";
import type { Task } from "../../../../core/shared/tasks/model.ts";

type SessionLocation = Pick<Task, "session_id" | "session_state_ref">;

/** Claude Code's folder of project transcripts, before resolving links. */
const projectsRoot = () =>
  resolve(
    (process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude")).normalize(
      "NFC",
    ),
    "projects",
  );

/** The real path of each project folder's transcript with this session ID. */
export async function sessionPaths(id: string) {
  const root = projectsRoot();
  const paths: string[] = [];

  try {
    for (const d of await readdir(root)) {
      try {
        paths.push(await realpath(join(root, d, `${id}.jsonl`)));
      } catch {}
    }
  } catch {}

  return paths;
}

/** Save each new ID immediately, then its transcript once it exists in just one project. */
export function sessionRecorder(c: RunContext) {
  // A resumed task already has a verified transcript. Another project may have a copy.
  let id = c.task.session_state_ref ? c.task.session_id : undefined;
  let located = !!id;

  return async (next: string) => {
    if (next === id && located) return;
    const paths = await sessionPaths(next);
    const ref = paths.length === 1 ? paths[0] : undefined;

    if (next !== id || ref) c.session(next, ref);
    id = next;
    located = paths.length > 0;
  };
}

export async function claudeSessionDeletionStatus(
  task: SessionLocation,
): Promise<SessionDeletionStatus> {
  try {
    return { available: true, ...(await sessionFiles(task)) };
  } catch (error) {
    return {
      available: false,
      message:
        error instanceof Error
          ? error.message
          : "The session location could not be verified.",
    };
  }
}

export async function deleteClaudeSession(
  task: SessionLocation,
  expectedVersion?: string,
) {
  const files = await sessionFiles(task);

  if (expectedVersion && expectedVersion !== files.version) {
    throw new Error(
      "Session files changed. Review the deletion details again.",
    );
  }

  // Delete only the recorded transcript and its companion folder. The SDK's
  // ID-based deletion can select the same ID in a different project.
  for (const { path, kind } of files.resources) {
    await rm(path, { force: true, recursive: kind === "directory" });

    if (await entryAt(path)) {
      throw new Error(`Claude session data remains after cleanup: ${path}`);
    }
  }
}

async function sessionFiles(task: SessionLocation) {
  const { id, root, project, symlinks } = await sessionProject(task);
  const resources: SessionDeletionResource[] = [];

  const identities: unknown[] = [
    root,
    await identity(root),
    project,
    await identity(project),
    symlinks,
  ];

  for (const [path, kind] of [
    [join(project, `${id}.jsonl`), "file"],
    [join(project, id), "directory"],
  ] as const) {
    const data = await entryAt(path);
    identities.push([path, data?.dev, data?.ino, data?.mode]);
    if (!data) continue;

    if (kind === "file" ? !data.isFile() : !data.isDirectory()) {
      throw new Error(
        "The recorded Claude session files are linked or have an unexpected type.",
      );
    }

    if (kind === "directory") await verifySessionTree(path);
    resources.push({ path, kind, ...(symlinks.length ? { symlinks } : {}) });
  }

  return {
    resources,
    version: createHash("sha256")
      .update(JSON.stringify(identities))
      .digest("hex"),
  };
}

async function sessionProject(task: SessionLocation) {
  const id = task.session_id;

  if (
    !id ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
  ) {
    throw new Error("The recorded Claude session ID is invalid.");
  }

  const ref = task.session_state_ref;

  if (!ref || !isAbsolute(ref)) {
    throw new Error("The Claude session location was not recorded.");
  }

  const configuredRoot = projectsRoot();

  let root = configuredRoot;

  try {
    root = await realpath(configuredRoot);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  const project = dirname(ref);

  if (basename(ref) !== `${id}.jsonl` || dirname(project) !== root) {
    throw new Error(
      "The recorded Claude session location does not match the current data folder.",
    );
  }

  // Windows reports a missing child even when its parent is a regular file.
  const store = await entryAt(root);

  if (store && !store.isDirectory()) {
    throw new Error("The Claude projects folder is invalid.");
  }

  const parent = await entryAt(project);

  if (parent && !parent.isDirectory()) {
    throw new Error("The Claude session project folder is linked or invalid.");
  }

  return { id, root, project, symlinks: await pathSymlinks(configuredRoot) };
}

async function verifySessionTree(path: string): Promise<void> {
  for (const entry of await readdir(path, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) {
      throw new Error("The Claude session files include a symbolic link.");
    }

    if (entry.isDirectory()) await verifySessionTree(join(path, entry.name));
  }
}

async function identity(path: string) {
  const data = await entryAt(path);

  return data ? [data.dev, data.ino, data.mode] : undefined;
}
