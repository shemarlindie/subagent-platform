import { realpath } from "node:fs/promises";
import { isAbsolute } from "node:path";

import type { Control } from "../tasks/runtime/control.ts";
import { listedWorktrees, worktreeMain } from "../workspaces/checkout.ts";
import { gitRepositoryRoot, gitWorkTreeRoot } from "../workspaces/git.ts";
import { within } from "../workspaces/workspace.ts";
import {
  hostProjectCandidate,
  isGitRoot,
  registeredFolder,
} from "./host-project.ts";
import { approvedFolder } from "./projects.ts";

/** The panel and get_current_project use the same read-only approval check. */
export async function resolveHostProject(
  c: Control,
  owner: string,
  directory?: string,
  session = false,
) {
  const candidate = await hostProjectCandidate(c, directory, session);
  if (!candidate) return undefined;

  return {
    repository: await approvedFolder(c, candidate.repository),
    candidate: {
      ...candidate,
      auto_register:
        session ||
        (isGitRoot(candidate) &&
          !!c.projects &&
          c.settings.shared(owner).projects.auto_register_chat),
    },
  };
}

/** A start targeting a subfolder of the chat checkout is a validation rejection. */
export class ChatSubfolderError extends Error {
  override name = "ChatSubfolderError";
}

/** Reject a subfolder of this checkout and leave other projects to normal access checks. */
async function targetsChatRoot(root: string, repository: string) {
  if (!isAbsolute(repository)) return false;
  const actual = await realpath(repository).catch(() => undefined);
  if (actual === root) return true;

  // A nested checkout or linked worktree gets its own access check.
  if (actual && within(root, actual)) {
    const checkout = await gitRepositoryRoot(actual).catch(() => undefined);

    if (checkout === root) {
      throw new ChatSubfolderError(`Use the repository root ${root}`);
    }
  }

  return false;
}

/**
 * Register the chat checkout from trusted host metadata. Only the transport
 * can supply `directory`, which may be a subfolder. An explicit task target
 * inside the checkout must name its root or this throws ChatSubfolderError.
 * Registration failures leave normal access checks in charge.
 */
export async function autoRegisterChatProject(
  c: Control,
  owner: string,
  directory?: string,
  repository?: string,
) {
  if (!c.projects || !c.settings.shared(owner).projects.auto_register_chat) {
    return undefined;
  }

  const candidate = await hostProjectCandidate(c, directory).catch(
    () => undefined,
  );

  if (!candidate || !isGitRoot(candidate)) return undefined;

  const root = candidate.repository;

  if (repository !== undefined && !(await targetsChatRoot(root, repository))) {
    return undefined;
  }

  try {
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

/** Resolve a folder to its checkout or plain project without granting a new root. */
async function sessionTarget(c: Control, root: string, repository: string) {
  if (!isAbsolute(repository)) return undefined;
  const actual = await realpath(repository).catch(() => undefined);
  if (!actual || actual === root) return actual;

  const folder = await sessionFolder(root, actual);
  if (!folder) return undefined;

  const checkout = await gitWorkTreeRoot(actual);

  if (!checkout) {
    if (folder !== root) return undefined;
    // A separately approved plain subproject keeps its own scope.
    const registered = registeredFolder(c, actual);

    return registered && within(root, registered) ? registered : root;
  }

  if (!within(folder, checkout)) return undefined;
  if (checkout === folder) return checkout;

  // A worktree inside the session root inherits approval when the root is added.
  if (
    folder === root &&
    ((await approvedFolder(c, checkout)) ||
      (await worktreeMain(checkout, [root]).catch(() => undefined)))
  ) {
    return checkout;
  }

  throw new Error(
    `Open a session in the nested repository ${checkout} to start a task there.`,
  );
}

/** Approve only the host's session project, after checking the requested target. */
export async function sessionProject(
  c: Control,
  directory?: string,
  repository?: string,
) {
  const candidate = await hostProjectCandidate(c, directory, true);
  if (!candidate) throw new Error(missingSessionProject);

  const root = candidate.repository;

  const target =
    repository === undefined ? root : await sessionTarget(c, root, repository);

  if (!target) {
    throw new Error(
      `Tasks from this session can only use its project, ${root}, or its linked worktrees.`,
    );
  }

  if (c.projects && !(await approvedFolder(c, root))) {
    await c.projects.register(root);
  }

  return target;
}

/** What an unapproved project needs before a task can use it. */
function approvalStep(session: boolean, auto: boolean) {
  if (session) return "Starting a task from this session approves it.";

  return auto
    ? "Starting a task for this repository from this chat adds it automatically. Otherwise ask the user to use Allow tasks here in the panel."
    : "Ask the user to use Allow tasks here in the panel before delegating to this project.";
}

/**
 * Read-only: report the thread's project and whether it is already approved.
 * `session` marks a host whose task starts approve the session's folder.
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
