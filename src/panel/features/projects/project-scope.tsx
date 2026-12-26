import { canNavigate } from "../../app/navigation/pages.ts";
import {
  useController,
  useSnapshot,
} from "../../app/state/controller-context.tsx";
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

  const chat =
    tasks && chatProjectOptions(tasks, counts, projects, chatProject);

  if (chat && !chat.options) {
    const key = chat.single ?? project ?? repository;

    return (
      <strong className="text-ellipsis" title={key}>
        {projectScopeName(key, projects)}
      </strong>
    );
  }

  const hidden = chat?.hidden;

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
        value={chat ? (chatProject ?? "") : (project ?? repository ?? "")}
        disabled={disabled}
        options={
          chat?.options ??
          projectOptions(projectChoices({ projects, project, repository }))
        }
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
