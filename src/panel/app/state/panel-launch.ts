import {
  projectTasks,
  reconcileChatProject,
  revealProject,
} from "../../features/projects/chat-projects.ts";
import type { TaskActions } from "../../features/tasks/controls/task-actions.ts";
import { DEFAULT_PAGE, PAGES } from "../navigation/pages.ts";
import { tasksInScope, type parsePanelScope } from "./scope-reconciliation.ts";
import { unloadedCounts } from "./task-list-read.ts";
import type { TaskSelection } from "./task-selection.ts";
import type { PanelData, PersistedViewState, Snapshot } from "./types.ts";

type Scope = NonNullable<ReturnType<typeof parsePanelScope>>;

/** A start updates an open chat through its next view. Only an explicit open navigates. */
export function panelLaunch(state: Snapshot, scope: Scope, data: PanelData) {
  if (state.chatProject !== undefined && data.result !== undefined) return;

  const { conversation, repository, project, revision } = scope;
  const chat = scope.chatProject !== undefined;
  const sameChat = chat && conversation === state.conversation;
  const taskLink = chat && !!data.panel_selection;

  // A link selects a task. Only a new chat needs to resolve its folder.
  if (taskLink && sameChat) return {};

  const candidate = projectCandidate(
    taskLink ? undefined : data.panel_project_candidate,
  );

  if (
    state.scopeKnown &&
    conversation === state.conversation &&
    repository === state.repository &&
    project === state.project &&
    revision === state.revision
  ) {
    return { candidate };
  }

  return {
    scope: {
      ...scope,
      ...candidate,
      ...(conversation &&
        PAGES[state.page].globalOnly && { page: DEFAULT_PAGE }),
      ...(sameChat && { chatProject: state.chatProject }),
      ...(taskLink && {
        repository: undefined,
        project: undefined,
        revision: "HEAD",
      }),
      scopeKnown: !taskLink,
    },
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
  taskActions: TaskActions,
): Partial<Snapshot> {
  const tasks = Array.isArray(data.tasks)
    ? taskActions.settle(tasksInScope(data.tasks, state))
    : undefined;

  const readCompleted = unloadedCounts(data.read_completed);
  const list = tasks ? { tasks, readCompleted, taskListLoading: false } : {};

  const chatProject = tasks
    ? reconcileChatProject(state.chatProject, tasks, readCompleted)
    : state.chatProject;

  const link =
    restored?.selected || restored?.browsing ? undefined : data.panel_selection;

  if (typeof link?.task_id === "string") {
    return {
      ...list,
      chatProject: revealProject(
        chatProject,
        tasks ?? state.tasks,
        link.task_id,
      ),
      ...selection.chooseFromHost(link.task_id, link.tab),
      filter: restored?.filter ?? (chatProject === undefined ? null : "all"),
      search: restored?.search ?? "",
    };
  }

  return {
    ...list,
    chatProject,
    ...(tasks &&
      !restored?.selected &&
      selection.fallback(projectTasks(tasks, chatProject))),
  };
}
