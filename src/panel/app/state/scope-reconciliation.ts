import { projectKey } from "../../../core/shared/projects/project-key.ts";
import {
  projectApproved,
  scopedProject,
} from "../../features/projects/selectors.ts";
import type { PanelData, Project, Snapshot, Task } from "./types.ts";

/** Whether the open dialog belongs to an earlier panel scope, so its form can't submit. */
export const dialogStale = (state: Pick<Snapshot, "dialog" | "scopeVersion">) =>
  state.dialog?.scope !== state.scopeVersion;

/** Validates host scope fields and supplies the panel's default revision. */
export function parsePanelScope(scope: PanelData["panel_scope"]) {
  if (
    !scope ||
    !(
      (typeof scope.conversation_id === "string" &&
        scope.conversation_id.length > 0) ||
      scope.conversation_id === null
    ) ||
    (scope.repository !== undefined && typeof scope.repository !== "string")
  ) {
    return undefined;
  }

  return {
    conversation: scope.conversation_id ?? undefined,
    chatProject: scope.conversation_id ? null : undefined,
    repository: scope.repository,
    project:
      scope.repository && typeof scope.project === "string"
        ? scope.project
        : undefined,
    revision: scope.revision ?? "HEAD",
  };
}

/** Applies the same scope restriction to opening data and refreshed task lists. */
export function tasksInScope(
  tasks: Task[],
  scope: Pick<
    Snapshot,
    "conversation" | "repository" | "project" | "chatProject"
  >,
) {
  const project = scopedProject(scope);

  return tasks.filter(
    (task) =>
      (!scope.conversation || task.conversation_id === scope.conversation) &&
      (!project || projectKey(task) === project),
  );
}

/** A grant can disappear while the user reviews worker settings or restores access. */
function reviewingStart({ projectAccess, dialog, newTask }: Snapshot) {
  const form = dialog?.kind === "delegate" ? dialog : newTask;

  return projectAccess?.source === "start" || !!form?.startPrompt;
}

/**
 * How a fresh project list invalidates the panel scope: "repository" when the
 * panel's own project was removed, "scope" when an open removal or New Task
 * dialog lost its project, and undefined otherwise. Other panels or the CLI
 * can remove projects too.
 */
export function projectRemovalReset(
  state: Snapshot,
  projects: Project[],
  removed: Project[],
  draftRepository: unknown,
): "repository" | "scope" | undefined {
  const { dialog, scopeVersion } = state;

  if (reviewingStart(state)) return undefined;

  const removedHere = (repository: string) =>
    removed.some((project) => project.repository === repository);

  if (
    !state.conversation &&
    state.repository &&
    removedHere(state.repository)
  ) {
    return "repository";
  }

  if (
    dialog?.kind === "remove-project" &&
    dialog.scope === scopeVersion &&
    !projects.some(
      (project) =>
        !project.inherited && project.repository === dialog.project.repository,
    )
  ) {
    return "scope";
  }

  if (dialog?.kind !== "delegate" || dialog.scope !== scopeVersion) {
    return undefined;
  }

  // The draft's project wins over the one the dialog opened with.
  const repository =
    typeof draftRepository === "string" ? draftRepository : dialog.repository;

  return repository &&
    projectApproved(removed, repository) &&
    !projectApproved(projects, repository)
    ? "scope"
    : undefined;
}
