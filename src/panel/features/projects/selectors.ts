import {
  MISSING_CHECKOUTS,
  projectKey,
} from "../../../core/shared/projects/project-key.ts";
import type { GitState } from "../../../core/shared/tasks/model.ts";
import { powershellQuote, shellQuote } from "../../../core/shared/text.ts";
import type { Snapshot, Task } from "../../app/state/types.ts";
import type { Project } from "./types.ts";

type ProjectScopeState = Pick<
  Snapshot,
  "chatProject" | "project" | "repository"
>;

/** Only a global project view limits task reads to one project. */
export const scopedProject = (state: ProjectScopeState) =>
  state.chatProject === undefined
    ? (state.project ?? state.repository)
    : undefined;

/** Group listed tasks by project, including projects with only older tasks left to load. */
export function groupTasksByProject(
  tasks: Task[],
  unloaded: Snapshot["readCompleted"],
) {
  const groups = Map.groupBy(tasks, projectKey);

  for (const key of Object.keys(unloaded ?? {})) {
    if (!groups.has(key)) groups.set(key, []);
  }

  return groups;
}

export function projectDisplayName(
  project: Pick<Project, "name" | "repository">,
) {
  const pathName = project.repository.split(/[\\/]/).filter(Boolean).at(-1);

  return project.name || pathName || project.repository;
}

/** Folder trust requires an individual registration, even for a linked checkout. */
export function canManageFolderTrust(row: Project) {
  return (
    row.kind === "repository" && !row.inherited && !row.missing && !row.pending
  );
}

export function registeredRepository(projects: Project[], repository: string) {
  return projects.some(
    (row) => row.repository === repository && canManageFolderTrust(row),
  );
}

// Use the service's paths even when the panel runs on a different OS.
const windowsPath = (path: string) => /^[a-z]:[\\/]|^\\\\/i.test(path);

/** Presentation of canonical registry paths; the service still validates access. */
export function projectApproved(projects: Project[], repository: string) {
  return projects.some(({ repository: root, kind }) => {
    if (root === repository) return true;
    if (kind !== "parent") return false;

    const separator = windowsPath(root) ? "\\" : "/";

    return repository.startsWith(
      root.endsWith(separator) ? root : root + separator,
    );
  });
}

/** Whether the task needs its project added again. A missing checkout has its own message. */
export const projectRemoved = (state: Snapshot, task: Task | undefined) =>
  Boolean(
    task &&
    state.projectsLoaded &&
    !(state.chat?.task === task.id && state.chat.missing) &&
    !projectApproved(state.projects, task.repository),
  );

/** Pick one target per group. Prefer the main checkout when it is registered. */
export function projectChoices({
  projects,
  repository,
  project,
}: Pick<Snapshot, "projects" | "repository" | "project">) {
  const groups = new Map<string, Project>();

  for (const row of projects) {
    if (row.kind !== "repository" || row.missing) continue;
    const key = projectKey(row);
    if (!groups.has(key) || row.repository === key) groups.set(key, row);
  }

  // A parent approval can supply the current checkout without a registry row.
  if (repository && !groups.has(project ?? repository)) {
    groups.set(project ?? repository, {
      repository,
      project,
      kind: "repository",
    });
  }

  return groups;
}

/** A checkout's custom name belongs only to its own registration. */
export function projectGroupName(key: string, target?: Project) {
  if (key === MISSING_CHECKOUTS) return "Missing checkouts";

  return projectDisplayName(
    target?.repository === key ? target : { repository: key },
  );
}

/** Project picker entries in the same order as the available checkouts. */
export function projectOptions(choices: ReadonlyMap<string, Project>) {
  return [
    { value: "", label: "All projects" },
    ...Array.from(choices, ([value, project]) => ({
      value,
      label: projectGroupName(value, project),
      description: project.repository,
    })),
  ];
}

/** Name the current scope even when only a linked checkout is registered. */
export function projectScopeName(key: string | undefined, projects: Project[]) {
  if (!key) return "All projects";
  const main = projects.find((row) => row.repository === key);

  return projectGroupName(key, main);
}

/** Whether a project's tasks must run in place, because worktrees need a commit. */
export const runsInPlace = (git?: GitState) =>
  git === "none" || git === "no_commits";

/** The short tag for a project without a commit. */
export function gitTag(git?: GitState) {
  if (git === "none") return "No Git";

  return git === "no_commits" ? "No commits" : undefined;
}

/** Names the folder, so the copied command can't set up the current one. */
export const gitInitCommand = (folder: string) =>
  "git init " +
  (windowsPath(folder) ? powershellQuote(folder) : shellQuote(folder));

export const changeDirectoryCommand = (folder: string) =>
  windowsPath(folder)
    ? "Set-Location -LiteralPath " + powershellQuote(folder)
    : "cd " + shellQuote(folder);

/** A project's path for a menu, with its tag when it has one. */
export function projectPathLabel(project: Project) {
  const tag = gitTag(project.git);

  return tag ? `${project.repository} · ${tag}` : project.repository;
}

/** Detached checkouts and older tasks have no launch branch. Use enough of the path to tell them apart. */
export function checkoutLabel(item: {
  repository: string;
  project?: string | null;
  checkout_branch?: string;
}) {
  if (item.project === undefined || item.project === item.repository) return;
  if (item.checkout_branch) return item.checkout_branch;
  const parts = item.repository.split(/[\\/]/).filter(Boolean);
  const folder = parts.at(-1);

  return item.project && folder !== item.project.split(/[\\/]/).at(-1)
    ? folder
    : parts.slice(-2).join("/");
}

export function worktreeCount(count: number) {
  return count + (count === 1 ? " linked worktree" : " linked worktrees");
}

export function checkoutName(
  row: Pick<Project, "repository" | "name" | "project" | "checkout_branch">,
) {
  const label = checkoutLabel(row);
  const name = projectDisplayName(row);

  return label && label !== name ? name + " · " + label : name;
}
