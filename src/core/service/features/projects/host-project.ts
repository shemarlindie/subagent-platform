import { opendir, realpath } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";

import type { GitState } from "../../../shared/tasks/model.ts";
import type { Control } from "../tasks/runtime/control.ts";
import {
  gitHeadState,
  gitWorkTreeRoot,
  WindowsWorktreeError,
} from "../workspaces/git.ts";
import { within } from "../workspaces/workspace.ts";
import { assertPlainFolderAllowed } from "./projects.ts";

export type HostProject = { repository: string; git?: GitState };

/** Codex can automatically add a chat's Git root even before the first commit. */
export const isGitRoot = (candidate: HostProject) =>
  candidate.git === "ready" || candidate.git === "no_commits";

/** A plain parent grants access only to Git repositories inside it. */
export const isPlainParent = (c: Control, { repository, git }: HostProject) =>
  git === "none" && c.projects?.registeredKind(repository) === "parent";

/** A failed probe of a folder macOS or file permissions may be hiding. */
const permissionDenied = (error: unknown) =>
  ["EACCES", "EPERM"].includes((error as NodeJS.ErrnoException).code ?? "") ||
  /Operation not permitted|Permission denied/.test(
    String((error as { stderr?: unknown }).stderr),
  );

/** The closest individually registered project containing a plain folder. */
export function registeredFolder(c: Control, actual: string) {
  return c.projects
    ?.list()
    .filter(
      (project) =>
        project.kind === "repository" && within(project.repository, actual),
    )
    .map((project) => project.repository)
    .sort((a, b) => b.length - a.length)[0];
}

/**
 * A Git root or plain folder, without granting access. Only chat suggestions
 * can use a registered ancestor or show a blocked folder for manual approval.
 * A session project needs the host's own usable folder.
 */
export async function hostProjectCandidate(
  c: Control,
  directory?: string,
  session = false,
): Promise<HostProject | undefined> {
  if (!directory) return undefined;

  try {
    const cwd = fileURLToPath(directory);
    if (!isAbsolute(cwd)) return undefined;

    let root: string | undefined;

    try {
      // Git for Windows can report no repository even when the folder is unreadable.
      await (await opendir(cwd)).close();
      root = await gitWorkTreeRoot(cwd);
    } catch (error) {
      if (!session && permissionDenied(error)) return { repository: cwd };
      throw error;
    }

    if (root) {
      return {
        repository: root,
        ...(await gitHeadState(root).then(
          (git) => ({ git }),
          () => ({}),
        )),
      };
    }

    const actual = await realpath(cwd);

    const registered = session ? undefined : registeredFolder(c, actual);

    if (!registered) await assertPlainFolderAllowed(actual);

    return { repository: registered ?? actual, git: "none" };
  } catch (error) {
    // The generic advice to check the folder's access would mislead.
    if (error instanceof WindowsWorktreeError) throw error;

    return undefined;
  }
}
