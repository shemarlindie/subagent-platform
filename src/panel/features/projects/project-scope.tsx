import { projectKey } from "../../../core/shared/projects/project-key.ts";
import { canNavigate } from "../../app/navigation/pages.ts";
import {
  useController,
  useSnapshot,
} from "../../app/state/controller-context.tsx";
import type { Task } from "../../app/state/types.ts";
import { Button } from "../../shared/components/button/button.tsx";
import { LookupField } from "../../shared/components/select/lookup-field.tsx";
import { TooltipWrapper } from "../../shared/components/tooltip.tsx";
import { TaskStatusIcon } from "../tasks/list/task-status-icon.tsx";
import { chatProjectOptions } from "./chat-projects.ts";
import {
  projectChoices,
  projectOptions,
  projectScopeName,
} from "./selectors.ts";

/** The global project switcher or a filter over the projects in this chat. */
export function ProjectScope() {
  const controller = useController();

  const {
    repository,
    project,
    projects,
    projectsLoaded,
    connected,
    scopeKnown,
    busy,
    manageable,
    chatProject,
    tasks,
    counts,
  } = useSnapshot(
    [
      "repository",
      "project",
      "projects",
      "projectsLoaded",
      "connected",
      "scopeKnown",
      "busy",
      "chatProject",
    ],
    (state) => ({
      manageable: canNavigate(state, "projects"),
      tasks: state.chatProject !== undefined ? state.tasks : undefined,
      counts: state.chatProject !== undefined ? state.readCompleted : undefined,
    }),
  );

  const chat =
    tasks && chatProjectOptions(tasks, counts, projects, chatProject);

  if (chat && chat.options.length <= 2) {
    const key = chat.options[1]?.value ?? project ?? repository;

    return (
      <strong className="text-ellipsis" title={key}>
        {projectScopeName(key, projects)}
      </strong>
    );
  }

  const disabled = !connected || !scopeKnown || !projectsLoaded || busy;
  const choices = projectChoices({ repository, project, projects });

  const selectProject = (key: string) => {
    if (chat) {
      return controller.run(() =>
        controller.selection.filterProject(key || null),
      );
    }

    const target = choices.get(key);

    controller.run(() =>
      controller.changeProject(target?.repository, target?.project),
    );
  };

  return (
    <div className="project-scope">
      <LookupField
        id="project-scope"
        label="Project scope"
        itemsLabel="projects"
        appearance="inline"
        value={chat ? (chatProject ?? "") : (project ?? repository ?? "")}
        disabled={disabled}
        options={chat?.options ?? projectOptions(choices)}
        onValueChange={selectProject}
        action={
          manageable
            ? {
                label: "Manage projects…",
                onSelect: () => controller.manageProjects(),
              }
            : undefined
        }
      />
      {chat && <HiddenRequests tasks={chat.hidden} disabled={disabled} />}
    </div>
  );
}

/** Opens the first request outside the filter, with its project named before navigation. */
function HiddenRequests({
  tasks,
  disabled,
}: {
  tasks: Task[];
  disabled: boolean;
}) {
  const controller = useController();
  const { projects } = useSnapshot(["projects"]);
  const [request] = tasks;
  if (!request) return null;
  const project = projectScopeName(projectKey(request), projects);

  const reveal = () => {
    controller.setSearch("");
    controller.setFilter("attention");
    controller.run(() => controller.selection.select(request.id, "chat"));
  };

  return (
    <TooltipWrapper label={requestLabel(tasks, project)}>
      <Button
        variant="ghost"
        className="project-input"
        disabled={disabled}
        onClick={reveal}
      >
        <TaskStatusIcon tone="attention" />
        {tasks.length}
      </Button>
    </TooltipWrapper>
  );
}

/** Name the destination and distinguish one project's requests from several projects' requests. */
function requestLabel(tasks: Task[], project: string) {
  if (tasks.length === 1) return `Open the task that needs input in ${project}`;
  const count = new Set(tasks.map(projectKey)).size;

  return count === 1
    ? `${tasks.length} tasks need input in ${project}. Open the first.`
    : `${tasks.length} tasks need input across ${count} other projects. Open the first in ${project}.`;
}
