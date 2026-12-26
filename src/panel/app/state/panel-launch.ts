import {
  projectTasks,
  reconcileChatProject,
  revealProject,
} from "../../features/projects/chat-projects.ts";
import type { UnreadActions } from "../../features/tasks/unread/unread-actions.ts";
import { DEFAULT_PAGE, PAGES } from "../navigation/pages.ts";
import { tasksInScope, type parsePanelScope } from "./scope-reconciliation.ts";
import { unloadedCounts } from "./task-list-read.ts";
import type { TaskSelection } from "./task-selection.ts";
import type { PanelData, PersistedViewState, Snapshot } from "./types.ts";

type Scope = NonNullable<ReturnType<typeof parsePanelScope>>;

/** A start updates an open chat through its next view. Only an explicit open navigates. */
export function panelLaunch(state: Snapshot, scope: Scope, data: PanelData) {
  const { conversation, repository, project, revision } = scope;

  const sameChat =
    scope.chatProject !== undefined && conversation === state.conversation;

  const useTarget = scope.chatProject === undefined || !data.panel_selection;
  if (state.chatProject !== undefined && data.result !== undefined) return;
  if (sameChat && !useTarget) return { useTarget };

  const changed =
    !state.scopeKnown ||
    conversation !== state.conversation ||
    repository !== state.repository ||
    project !== state.project ||
    revision !== state.revision;

  return {
    useTarget,
    scope: changed
      ? {
          ...scope,
          ...(conversation && PAGES[state.page].globalOnly
            ? { page: DEFAULT_PAGE }
            : {}),
          ...(sameChat && { chatProject: state.chatProject }),
          ...(!useTarget && {
            repository: undefined,
            project: undefined,
            revision: "HEAD",
          }),
          scopeKnown: useTarget,
        }
      : undefined,
  };
}

/** The host folder the user can approve, independent of list navigation. */
export function projectCandidate(
  candidate: PanelData["panel_project_candidate"],
) {
  return {
    projectCandidate:
      typeof candidate?.repository === "string"
        ? candidate.repository
        : undefined,
    projectCandidateAuto: candidate?.auto_register === true,
    projectCandidateGit: candidate?.git,
  };
}

/** Show the opening list before the first refresh, respecting a restored task or list. */
export function openingTasks(
  state: Snapshot,
  data: PanelData,
  restored: PersistedViewState | undefined,
  selection: TaskSelection,
  unread: UnreadActions,
): Partial<Snapshot> {
  const hostTaskId =
    typeof data.panel_selection?.task_id === "string" &&
    !restored?.selected &&
    !restored?.browsing
      ? data.panel_selection.task_id
      : undefined;

  const patch: Partial<Snapshot> = {};
  let chatProject = state.chatProject;

  if (Array.isArray(data.tasks)) {
    const tasks = tasksInScope(data.tasks, state);
    patch.tasks = unread.settle(tasks);
    patch.readCompleted = unloadedCounts(data.read_completed);
    patch.taskListLoading = false;
    chatProject = reconcileChatProject(chatProject, tasks, patch.readCompleted);

    if (!hostTaskId && !restored?.selected) {
      Object.assign(
        patch,
        selection.fallback(projectTasks(tasks, chatProject)),
      );
    }
  }

  if (hostTaskId) {
    return {
      ...patch,
      chatProject: revealProject(
        chatProject,
        patch.tasks ?? state.tasks,
        hostTaskId,
      ),
      ...selection.chooseFromHost(hostTaskId, data.panel_selection?.tab),
      filter: restored?.filter ?? (chatProject === undefined ? null : "all"),
      search: restored?.search ?? "",
    };
  }

  return { ...patch, chatProject };
}
