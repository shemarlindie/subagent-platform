import { isAbsolute } from "node:path";

import type { Control } from "../tasks/runtime/control.ts";
import { listedWorktrees, worktreeMain } from "../workspaces/checkout.ts";
import { gitRepositoryRoot, gitWorkTreeRoot } from "../workspaces/git.ts";
import { accessibleRealpath, within } from "../workspaces/workspace.ts";
import {
  hostProjectCandidate,
  isGitRoot,
  isPlainParent,
  registeredFolder,
} from "./host-project.ts";
import {
  approvedFolder,
  parentApprovalConflict,
  projectRepository,
} from "./projects.ts";

/** The panel and get_current_project use the same read-only approval check. */
export async function resolveHostProject(
  c: Control,
  owner: string,
  directory?: string,
  session = false,
) {
  const candidate = await hostProjectCandidate(c, directory, session);
  if (!candidate) return undefined;

  const auto = session
    ? !isPlainParent(c, candidate)
    : isGitRoot(candidate) &&
      !!c.projects &&
      c.settings.shared(owner).projects.auto_register_chat;

  return {
    repository: await approvedFolder(c, candidate.repository),
    candidate: { ...candidate, auto_register: auto },
  };
}

/**
 * Register the thread's Git root when a task is started from that thread.
 * A folder without Git stays the user's choice.
 * `directory` is the host's hint from transport metadata. Model tool arguments
 * cannot supply it.
 * `repository` is the task target: an explicit target must be inside the thread
 * root, while an omitted one may use it as the task default.
 * Best-effort: a failure here never blocks the task itself.
 */
export async function autoRegisterChatProject(
  c: Control,
  owner: string,
  directory?: string,
  repository?: string,
) {
  try {
    if (!c.projects || !c.settings.shared(owner).projects.auto_register_chat) {
      return undefined;
    }

    const candidate = await hostProjectCandidate(c, directory);

    if (!candidate || !isGitRoot(candidate)) return undefined;
    const root = candidate.repository;

    if (
      repository !== undefined &&
      (!isAbsolute(repository) ||
        (await gitRepositoryRoot(repository)) !== root)
    ) {
      return undefined;
    }

    // Keep existing grants as they are instead of adding a redundant narrower row.
    if (!(await approvedFolder(c, root))) await c.projects.register(root);

    return root;
  } catch {
    return undefined;
  }
}

const missingSessionProject =
  "This session's folder can't be used as a project. Open a session in an accessible project folder.";

/** Verify a linked worktree from the session root before running Git outside it. */
async function sessionFolder(root: string, actual: string) {
  if (within(root, actual)) return root;

  const linked = await listedWorktrees(root).catch(() => []);

  for (const { path } of linked) {
    if (
      within(path, actual) &&
      (await worktreeMain(path, [root]).catch(() => undefined))
    ) {
      return path;
    }
  }

  return undefined;
}

/** Give Claude the resolved path to show without granting access or changing targets. */
function needsApproval(repository: string) {
  const request = JSON.stringify({ review_project: repository });

  return new Error(
    `Check the project root. To request approval, call open_panel with ${request}. Wait for the user to approve and ask you to retry. Keep the same destination.`,
  );
}

/** Resolve a subfolder of the session checkout or one of its verified worktrees. */
async function sessionTarget(
  c: Control,
  root: string,
  folder: string,
  actual: string,
) {
  if (actual === root) return root;

  const checkout = await gitWorkTreeRoot(actual);

  if (!checkout) {
    if (folder !== root) {
      throw new Error(`Cannot verify the worktree at ${folder}.`);
    }

    // A separately approved plain subproject keeps its own scope.
    const registered = registeredFolder(c, actual);

    return registered && within(root, registered) ? registered : root;
  }

  if (!within(folder, checkout)) {
    throw new Error(`Use the checkout root ${checkout}.`);
  }

  if (checkout === folder) return checkout;

  if (folder !== root) {
    throw new Error(
      `Open a session in the nested repository ${checkout} to start a task there.`,
    );
  }

  // A worktree inside the session root inherits approval when the root is added.
  if (
    (await approvedFolder(c, checkout)) ||
    (await worktreeMain(checkout, [root]).catch(() => undefined))
  ) {
    return checkout;
  }

  throw needsApproval(checkout);
}

/** A wrong checkout path or failed Git probe cannot be fixed by approving it again. */
async function otherProject(c: Control, actual: string) {
  try {
    return await projectRepository(c, actual);
  } catch (error) {
    // Only probe Git inside a saved project or parent.
    const roots = c.projects
      ?.list()
      .filter((row) => within(row.repository, actual));

    if (!roots?.length) throw needsApproval(actual);
    const exact = roots.find((row) => row.repository === actual);
    if (exact?.kind === "repository") throw error;

    const checkout = await gitWorkTreeRoot(actual);

    if (checkout && checkout !== actual) {
      throw new Error(`Use the checkout root ${checkout}.`, { cause: error });
    }

    if (checkout && roots.some((row) => row.kind === "parent")) throw error;
    if (exact) throw new Error(parentApprovalConflict, { cause: error });
    throw needsApproval(actual);
  }
}

/** Starting elsewhere needs an existing grant and must not approve the session folder. */
export async function sessionProject(
  c: Control,
  directory?: string,
  repository?: string,
) {
  const candidate = await hostProjectCandidate(c, directory, true);
  if (!candidate) throw new Error(missingSessionProject);

  const root = candidate.repository;

  if (repository !== undefined && !isAbsolute(repository)) {
    throw new Error("Use an absolute repository path");
  }

  const actual =
    repository === undefined ? root : await accessibleRealpath(repository);

  const folder = await sessionFolder(root, actual);

  if (!folder) return otherProject(c, actual);

  const target = await sessionTarget(c, root, folder, actual);

  if (isPlainParent(c, candidate)) {
    if (target === root) throw new Error(parentApprovalConflict);

    return target;
  }

  if (c.projects && !(await approvedFolder(c, root))) {
    await c.projects.register(root, "repository", true);
  }

  return target;
}

/** What an unapproved project needs before a task can use it. */
function approvalStep(session: boolean, auto: boolean) {
  if (session) {
    return auto
      ? "Omit repository to start a task here and approve this project."
      : parentApprovalConflict;
  }

  return auto
    ? "Starting a task for this repository from this chat adds it automatically. Otherwise ask the user to use Allow tasks here in the panel."
    : "Ask the user to use Allow tasks here in the panel before delegating to this project.";
}

/**
 * Read-only: report the thread's project and whether it is already approved.
 * `session` marks a host whose local starts approve the session's folder.
 */
export async function currentChatProject(
  c: Control,
  owner: string,
  directory?: string,
  session = false,
) {
  const project = await resolveHostProject(c, owner, directory, session);

  if (!project) {
    if (session) throw new Error(missingSessionProject);
    throw new Error(
      "The host supplied no usable local project directory. Use the absolute repository path from the task context. If it needs approval, direct the user to Add project in the panel.",
    );
  }

  const { auto_register, ...candidate } = project.candidate;

  return {
    ...candidate,
    registered: !!project.repository,
    auto_register_on_task_start: auto_register,
    ...(!project.repository && {
      next_step: approvalStep(session, auto_register),
    }),
  };
}
