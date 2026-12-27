import { MISSING_CHECKOUTS } from "../../../../../core/shared/projects/project-key.ts";
import {
  chatProjectGroups,
  hiddenProjectRequests,
  openProjectRequest,
} from "../../../../../panel/features/projects/chat-projects.ts";
import {
  projectChoices,
  projectOptions,
  projectScopeName,
} from "../../../../../panel/features/projects/selectors.ts";
import {
  effectiveFilter,
  emptyListText,
  FILTER_LABELS,
  filterCounts,
  FILTERS,
  listProject,
  showFilter,
  taskSearchPending,
} from "../../../../../panel/features/tasks/list/selectors.ts";
import type {
  Filter,
  Task,
} from "../../../../../panel/features/tasks/types.ts";
import { Action, actionPress } from "../../ui/action.tsx";
import { Dot } from "../../ui/dot.tsx";
import { Box, Button, Select, Text } from "../../ui/elements.ts";
import { Tooltip } from "../../ui/tooltip.tsx";
import { view } from "../../ui/view.ts";

/** What the list covers, such as "web-app · This conversation". */
export function scopeSubtitle() {
  const { state } = view();
  const key = listProject(state);

  return [
    key && projectScopeName(key, state.projects),
    state.conversation ? "This conversation" : "All conversations",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The pane names the attention filter after its Needs you section. */
function filterLabel(filter: Filter, count: number, searching: boolean) {
  if (filter === "all") return "All tasks";
  const label = filter === "attention" ? "Needs you" : FILTER_LABELS[filter];

  return filter === "completed" && searching ? label : `${label} · ${count}`;
}

/** What the list says when no task matches its search and filter. */
export function emptyText(search: string, filter: Filter) {
  if (filter !== "attention") return emptyListText(search, filter);

  return search
    ? `No tasks match “${search}” in Needs you.`
    : "Nothing needs you.";
}

// All leads the menu. The rest keep the panel's order.
const MENU_FILTERS: Filter[] = [
  "all",
  ...FILTERS.filter((filter) => filter !== "all"),
];

/** The status filter, with a count beside each filter that holds tasks. */
function FilterSelect() {
  const { controller, state } = view();
  const counts = filterCounts(state);
  const current = effectiveFilter(state);
  const searching = taskSearchPending(state);

  return (
    <Select
      key="Task filter"
      value={current}
      options={MENU_FILTERS.filter((filter) =>
        showFilter(filter, current, counts[filter]),
      ).map((filter) => ({
        value: filter,
        label: filterLabel(filter, counts[filter], searching),
      }))}
      onSelect={(value) => {
        const filter = FILTERS.find((filter) => filter === value);
        if (filter) controller.setFilter(filter);
      }}
    />
  );
}

/**
 * The list's controller, with the list marked as open. A project's scope
 * otherwise opens a task by itself.
 */
function keepListOpen() {
  const { controller } = view();
  controller.selection.showList();

  return controller;
}

/** Lists one project's tasks, or every project's. */
export const openProject = (key: string) => keepListOpen().showProject(key);

/** Lists every conversation's tasks. */
export const openAllConversations = () => keepListOpen().allChats();

/** Chat choices come from task history, global choices from approved projects. */
export function ProjectSelect() {
  const { controller, state } = view();
  if (!state.projectsLoaded) return null;
  const { chatProject, tasks, projects, readCompleted } = state;

  const groups =
    chatProject === undefined
      ? undefined
      : chatProjectGroups(tasks, readCompleted, chatProject);

  if (groups && groups.size < 2) return null;

  const options = groups
    ? ["", ...groups.keys()].map((value) => ({
        value,
        label: projectScopeName(value, projects),
      }))
    : projectOptions(projectChoices(state));

  // Claude's picker shows only the label. Use paths when project names collide.
  const byName = Map.groupBy(options, (option) => option.label);

  for (const option of options) {
    if (!option.value || option.value === MISSING_CHECKOUTS) continue;
    if (byName.get(option.label)?.length === 1) continue;
    option.label = option.value;
  }

  return (
    <Select
      key="Project"
      value={listProject(state) ?? ""}
      options={options}
      onSelect={(value) => controller.run(() => openProject(value))}
    />
  );
}

/** A request outside the selected project must remain reachable. */
function HiddenProjectInput() {
  const { state, controller } = view();

  const hidden = hiddenProjectRequests(
    state.tasks,
    state.projects,
    state.chatProject,
  );

  if (!hidden) return null;
  const disabled = !state.connected || state.busy;

  return (
    <Box flexGrow={1} justifyContent="flex-end">
      <Tooltip
        id="hidden-project-input"
        text="Open the next task that needs input"
      >
        <Button
          key="hidden-project-input"
          plain
          label={hidden.label}
          onPress={actionPress(
            () => openProjectRequest(controller, hidden.id),
            disabled,
          )}
        >
          <Box
            alignItems="center"
            columnGap={0.5}
            paddingX="sm"
            minHeight={1.4}
          >
            <Dot tone="attention" />
            <Text tabular dimColor={disabled}>
              {hidden.count}
            </Text>
          </Box>
        </Button>
      </Tooltip>
    </Box>
  );
}

/** Lists this conversation's tasks or every conversation's. */
function ConversationSelect() {
  const { controller, state, showSession } = view();

  return (
    <Select
      key="Conversation"
      value={state.conversation ? "this" : "all"}
      options={[
        { value: "this", label: "This conversation" },
        { value: "all", label: "All conversations" },
      ]}
      onSelect={(value) => {
        if (value === "all") controller.run(openAllConversations);
        else if (!state.conversation) showSession();
      }}
    />
  );
}

type ListControlsProps = {
  rows?: { filter: Filter; tasks: Task[] };
  search?: boolean;
};

/** Search adds a conversation picker to the task list's filters. */
export function ListControls({ rows, search }: ListControlsProps) {
  const { controller } = view();

  const unread =
    rows?.filter === "unread" && rows.tasks.some((task) => task.unread);

  return (
    <Box gap="xs" alignItems="center" flexWrap="wrap">
      {search && <ConversationSelect />}
      <ProjectSelect />
      <FilterSelect />
      {unread && (
        <Box flexGrow={1} justifyContent="flex-end">
          <Action
            id="mark-all-read"
            label="Mark all read"
            quiet
            onPress={() =>
              controller.taskActions.unread.markAllRead(rows.tasks)
            }
          />
        </Box>
      )}
      <HiddenProjectInput />
    </Box>
  );
}
