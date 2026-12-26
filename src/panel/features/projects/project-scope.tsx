import { MISSING_CHECKOUTS } from "../../../core/shared/projects/project-key.ts";
import { canNavigate } from "../../app/navigation/pages.ts";
import {
  useController,
  useSnapshot,
} from "../../app/state/controller-context.tsx";
import { Button } from "../../shared/components/button/button.tsx";
import { LookupField } from "../../shared/components/select/lookup-field.tsx";
import { TooltipWrapper } from "../../shared/components/tooltip.tsx";
import { GroupSignals } from "../tasks/list/group-signals.tsx";
import { TaskStatusIcon } from "../tasks/list/task-status-icon.tsx";
import { chatProjectGroups, hiddenProjectRequests } from "./chat-projects.ts";
import {
  projectChoices,
  projectOptions,
  projectScopeName,
} from "./selectors.ts";

/** The global project switcher or a filter over the projects in this chat. */
export function ProjectScope() {
  const controller = useController();

  const {
    tasks,
    counts,
    projects,
    project,
    repository,
    chatProject,
    disabled,
    manageable,
  } = useSnapshot(
    ["repository", "project", "projects", "chatProject"],
    (state) => ({
      disabled:
        !state.connected ||
        !state.scopeKnown ||
        !state.projectsLoaded ||
        state.busy,
      manageable: canNavigate(state, "projects"),
      tasks: state.chatProject !== undefined ? state.tasks : undefined,
      counts: state.chatProject !== undefined ? state.readCompleted : undefined,
    }),
  );

  const groups = tasks && chatProjectGroups(tasks, counts);

  // Keep the selected option while its last task is being archived.
  if (groups && chatProject && !groups.has(chatProject)) {
    groups.set(chatProject, []);
  }

  if (groups && !chatProject && groups.size < 2) {
    const key = groups.keys().next().value ?? project ?? repository;

    return (
      <strong className="text-ellipsis" title={key}>
        {projectScopeName(key, projects)}
      </strong>
    );
  }

  const hidden = tasks && hiddenProjectRequests(tasks, projects, chatProject);

  const options = groups
    ? [
        { value: "", label: "All projects in this chat" },
        ...Array.from(groups, ([value, rows]) => ({
          value,
          label: projectScopeName(value, projects),
          description: value === MISSING_CHECKOUTS ? undefined : value,
          labelSuffix: <GroupSignals tasks={rows} tooltips />,
        })),
      ]
    : projectOptions(projectChoices({ projects, project, repository }));

  function openRequest(id: string) {
    controller.setSearch("");
    controller.setFilter("attention");
    controller.run(() => controller.selection.select(id, "chat"));
  }

  return (
    <div className="project-scope">
      <LookupField
        id="project-scope"
        label="Project scope"
        itemsLabel="projects"
        appearance="inline"
        value={groups ? (chatProject ?? "") : (project ?? repository ?? "")}
        disabled={disabled}
        options={options}
        onValueChange={(key) =>
          controller.run(() => controller.showProject(key))
        }
        action={
          manageable
            ? {
                label: "Manage projects…",
                onSelect: () => controller.manageProjects(),
              }
            : undefined
        }
      />
      {hidden && (
        <TooltipWrapper label={hidden.label}>
          <Button
            variant="ghost"
            className="project-input"
            disabled={disabled}
            onClick={() => openRequest(hidden.id)}
          >
            <TaskStatusIcon tone="attention" />
            {hidden.count}
          </Button>
        </TooltipWrapper>
      )}
    </div>
  );
}
