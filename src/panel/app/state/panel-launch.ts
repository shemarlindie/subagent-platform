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
import type { PanelData, PersistedViewState, Snapshot, Task } from "./types.ts";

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

  if (
    data.review_project &&
    state.scopeKnown &&
    conversation === state.conversation
  ) {
    return;
  }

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
  const link =
    restored?.selected || restored?.browsing ? undefined : data.panel_selection;

  // Opening data omits older pages. Use it to seed the list or reveal a linked task.
  if (!state.taskListLoading && !link) return {};

  const readCompleted = unloadedCounts(data.read_completed);
  let { chatProject } = state;
  let tasks: Task[] | undefined;

  if (Array.isArray(data.tasks)) {
    const listed = tasksInScope(data.tasks, state);
    tasks = taskActions.settle(listed);

    chatProject = reconcileChatProject(
      chatProject,
      listed,
      tasks,
      readCompleted,
    );
  }

  const list = tasks ? { tasks, readCompleted, taskListLoading: false } : {};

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
      selection.reconcile(projectTasks(tasks, chatProject))),
  };
}
