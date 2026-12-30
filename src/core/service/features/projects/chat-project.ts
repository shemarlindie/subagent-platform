import { lstat, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  reviewableProject,
  type ProjectAccessRequest,
} from "../../../shared/projects/project-access.ts";
import type { Control } from "../tasks/runtime/control.ts";
import { listedWorktrees, worktreeMain } from "../workspaces/checkout.ts";
import { gitRepositoryRoot, gitWorkTreeRoot } from "../workspaces/git.ts";
import {
  accessibleRealpath,
  ProjectTargetError,
  within,
} from "../workspaces/workspace.ts";
import {
  hostProjectCandidate,
  isGitRoot,
  isPlainParent,
  registeredFolder,
  type HostProject,
} from "./host-project.ts";
import {
  approvedFolder,
  assertPlainFolderAllowed,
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

class ChatSubfolderError extends ProjectTargetError {
  override name = "ChatSubfolderError";
}

/** Only register the host's canonical checkout, preserving any inherited approval. */
async function registerHostProject(c: Control, root: string) {
  if (c.projects && !(await approvedFolder(c, root))) {
    await c.projects.register(root, "repository", true);
  }
}

/**
 * Approve the chat's Git root when the task targets it. Only transport
 * metadata can supply the chat directory, which may be a subfolder.
 * Throw if the task itself targets a subfolder of that checkout.
 */
export async function autoRegisterChatProject(
  c: Control,
  owner: string,
  directory: string | undefined,
  repository: string | undefined,
) {
  if (!repository || !isAbsolute(repository)) return;

  if (!c.projects || !c.settings.shared(owner).projects.auto_register_chat) {
    return;
  }

  const candidate = await hostProjectCandidate(c, directory).catch(
    () => undefined,
  );

  if (!candidate || !isGitRoot(candidate)) return;

  const root = candidate.repository;
  const actual = await realpath(repository).catch(() => undefined);

  if (!actual || !within(root, actual)) return;

  if (actual !== root) {
    // A nested repository or linked worktree has its own root.
    const checkout = await gitRepositoryRoot(actual).catch(() => undefined);

    if (checkout !== root) return;
    throw new ChatSubfolderError(`Use the repository root ${root}`);
  }

  // Task creation still checks access if automatic registration fails.
  await registerHostProject(c, root).catch(() => undefined);
}

/**
 * Check for a checkout marker without launching Git in an unapproved folder.
 * This hint never selects a root. Registration still checks with Git.
 */
async function checkApprovalTarget(repository: string) {
  for (let folder = repository; ; folder = dirname(folder)) {
    const marker = await lstat(join(folder, ".git")).catch(() => undefined);

    if (marker?.isFile() || marker?.isDirectory() || marker?.isSymbolicLink()) {
      if (folder === repository) return;
      throw new ChatSubfolderError(`Use the repository root ${folder}`);
    }

    if (folder === dirname(folder)) break;
  }

  await assertPlainFolderAllowed(repository);
}

function approvalRequest(
  tool: "open_panel" | "open_subagent_platform",
  repository: string,
) {
  const request = JSON.stringify({ review_project: repository });

  return `Call ${tool} with ${request}. Wait for the user to approve and ask you to retry.`;
}

/** Describe the access a blocked Codex start needs. Throw if approval cannot help. */
export async function chatProjectAccess(
  c: Control,
  directory: string | undefined,
  repository: string,
): Promise<ProjectAccessRequest> {
  if (c.projects?.registeredKind(repository) === "parent") {
    throw new ProjectTargetError(parentApprovalConflict);
  }

  await checkApprovalTarget(repository);
  const chat = await hostProjectCandidate(c, directory).catch(() => undefined);

  const action =
    chat?.repository === repository
      ? "In this chat's Delegated Work panel, choose Allow tasks here (+)."
      : "Open Delegated Work in the sidebar, then choose Manage projects… → Add project from the project menu.";

  const message = `Subagent Platform needs approval for ${repository}. ${action}`;

  if (!reviewableProject(repository)) throw new ProjectTargetError(message);

  return { review_project: repository, message };
}

export function chatApprovalError({
  review_project,
  message,
}: ProjectAccessRequest) {
  const request = approvalRequest("open_subagent_platform", review_project);

  return new ProjectTargetError(
    `${request} If the panel cannot open, give these directions. ${message}`,
  );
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
  const request = approvalRequest("open_panel", repository);

  return new ProjectTargetError(
    `Check the project root. ${request} Keep the same destination.`,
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
    throw new ChatSubfolderError(`Use the checkout root ${checkout}.`);
  }

  if (checkout === folder) return checkout;

  if (folder !== root) {
    throw new ProjectTargetError(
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
      throw new ChatSubfolderError(`Use the checkout root ${checkout}.`, {
        cause: error,
      });
    }

    if (checkout && roots.some((row) => row.kind === "parent")) throw error;

    if (exact) {
      throw new ProjectTargetError(parentApprovalConflict, { cause: error });
    }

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
  if (!candidate || !directory) throw new Error(missingSessionProject);

  const root = candidate.repository;

  if (repository !== undefined && !isAbsolute(repository)) {
    throw new ProjectTargetError("Use an absolute repository path");
  }

  const path = repository ?? fileURLToPath(directory);
  const actual = await accessibleRealpath(path);
  const alias = path !== actual ? { path, target: actual } : undefined;

  // The task uses the resolved checkout, but a redirected path invalidates a pending answer.
  if (repository === undefined && !within(root, actual)) {
    throw new ProjectTargetError(missingSessionProject);
  }

  const folder = await sessionFolder(root, actual);

  if (!folder) return { repository: await otherProject(c, actual), alias };

  const target =
    repository === undefined
      ? root
      : await sessionTarget(c, root, folder, actual);

  if (isPlainParent(c, candidate)) {
    if (target === root) throw new ProjectTargetError(parentApprovalConflict);

    return { repository: target, alias };
  }

  await registerHostProject(c, root);

  return { repository: target, alias };
}

/** What an unapproved project needs before a task can use it. */
function approvalStep(
  c: Control,
  session: boolean,
  candidate: HostProject & { auto_register: boolean },
) {
  if (isPlainParent(c, candidate)) return parentApprovalConflict;

  const { repository, git, auto_register } = candidate;

  if (session) {
    return "Omit repository to start a task here and approve this project.";
  }

  if (auto_register) {
    return "Starting a task for this repository from this chat adds it automatically. Otherwise ask the user to use Allow tasks here in the panel.";
  }

  if (git && reviewableProject(repository)) {
    const request = approvalRequest("open_subagent_platform", repository);

    return `${request} The user can choose Allow tasks here in the panel.`;
  }

  return "Ask the user to use Allow tasks here in the panel before delegating to this project.";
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
      next_step: approvalStep(c, session, project.candidate),
    }),
  };
}
