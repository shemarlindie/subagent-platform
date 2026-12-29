import { useEffect, useState } from "react";
import { useFormContext, useWatch } from "react-hook-form";

import { aboveEffortCap } from "../../../../../core/shared/providers/policy.ts";
import { useSnapshot } from "../../../../app/state/controller-context.tsx";
import type { NewTaskState, Project } from "../../../../app/state/types.ts";
import { useAutoList } from "../../../../shared/components/motion/auto-list.ts";
import { scopedProject } from "../../../projects/selectors.ts";
import type { DelegateFormState } from "../../delegate-initial-values.ts";
import type { DelegateValues } from "../../delegate-values.ts";
import { taskWorker, type TaskWorker } from "../../delegation.ts";
import { useFormSpeed } from "../../use-form-speed.ts";
import type { useProjectWorkers } from "../../use-project-workers.ts";
import { useTaskPermission } from "../../use-task-permission.ts";
import { ModelChip } from "./model-chip.tsx";
import { PermissionChip } from "./permission-chip.tsx";
import { ProfileChip } from "./profile-chip.tsx";
import { ProfileSettingsToggle } from "./profile-settings-toggle.tsx";
import { ProjectChip } from "./project-chip.tsx";
import { ReasoningChip } from "./reasoning-chip.tsx";
import { resolvedOptions, settingsSummary } from "./resolved-options.ts";

type NewTaskOptionsProps = {
  newTask: NewTaskState;
  state: DelegateFormState;
  choices: Project[];
  repository: string;
  project: ReturnType<typeof useProjectWorkers>;
  worker: TaskWorker;
};

/** Keep the profile visible when the user collapses the task options. */
export function NewTaskOptions({
  newTask,
  state,
  choices,
  repository,
  project,
  worker,
}: NewTaskOptionsProps) {
  const busy = useSnapshot((snapshot) => snapshot.busy);
  const scoped = Boolean(scopedProject(state));

  const form = useFormContext<DelegateValues>();
  const { control, setValue } = form;

  const values = useWatch({
    control,
    name: ["profile", "model", "reasoning_effort", "permission_mode"],
  });

  const [profile, model, reasoning, mode] = values;

  const [expanded, setExpanded] = useState(() =>
    Boolean(model || (reasoning && reasoning !== "default")),
  );

  const [optionsRef] = useAutoList<HTMLDivElement>();
  const { statuses } = newTask;

  const loading =
    statuses.workers === "loading" || statuses.settings === "loading";

  // The model, reasoning and mode chips wait for the project's read.
  const settingsLoading = loading || project.pending;

  const disabled =
    busy || statuses.settings !== "ready" || statuses.workers !== "ready";

  const resolved = resolvedOptions(newTask, project.workers, worker, model);

  // Clearing a model may switch back to another worker.
  const fallback = model
    ? resolvedOptions(
        newTask,
        project.workers,
        taskWorker({ profile, model: "" }, newTask.defaults, project.workers),
        "",
      )
    : resolved;

  const speed = useFormSpeed(form, resolved, settingsLoading);

  const permission = useTaskPermission(
    worker,
    mode,
    setValue,
    newTask.defaults,
  );

  // A catalog refresh can invalidate the choice even while the chips are hidden.
  const { supported, cap } = resolved;

  useEffect(() => {
    if (disabled || project.pending || !reasoning || reasoning === "default") {
      return;
    }

    if (
      (resolved.canValidate && !supported.includes(reasoning)) ||
      aboveEffortCap(reasoning, cap)
    ) {
      setValue("reasoning_effort", "default");
    }
  }, [
    disabled,
    project.pending,
    reasoning,
    supported,
    cap,
    setValue,
    resolved.canValidate,
  ]);

  return (
    <div
      ref={optionsRef}
      className="new-task-options"
      data-expanded={expanded}
      role="group"
      aria-label="Task options"
    >
      {(!scoped ||
        state.project ||
        choices.length > 1 ||
        repository !== state.repository) && (
        <ProjectChip
          projects={choices}
          scoped={scoped}
          added={newTask.addedProject}
          loading={
            statuses.projects === "loading" || statuses.context === "loading"
          }
          disabled={busy || statuses.projects !== "ready"}
        />
      )}
      <ProfileChip
        workers={state.workers}
        loading={loading && !profile}
        disabled={disabled}
      />
      {/* Direct children keep their own boxes for list motion and chip wrapping. */}
      {expanded && (
        <>
          <ModelChip
            key={project.access}
            workers={project.workers}
            inherited={fallback.model}
            footer={resolved.modelsFooter}
            speed={speed}
            loading={settingsLoading}
            disabled={disabled}
          />
          {resolved.removed && (
            <span className="help">No longer listed for this project.</span>
          )}
          <ReasoningChip
            key={`reasoning-${project.access}`}
            supported={supported}
            inherited={resolved.reasoning}
            cap={cap}
            loading={settingsLoading}
            disabled={disabled}
          />
          <PermissionChip
            options={permission.options}
            loading={settingsLoading}
            disabled={disabled || Boolean(permission.requiredLabel)}
            tooltip={permission.requiredLabel}
          />
          {permission.blocked && (
            <span className="help warn">{permission.blocked}</span>
          )}
        </>
      )}
      <ProfileSettingsToggle
        controls={[
          "new-task-model",
          "new-task-reasoning",
          (permission.options || loading) && "new-task-permission",
        ]
          .filter(Boolean)
          .join(" ")}
        expanded={expanded}
        speed={speed.faster}
        {...settingsSummary(
          resolved,
          project.workers,
          permission,
          [model, reasoning, permission.value],
          speed.faster,
        )}
        loading={settingsLoading}
        onToggle={() => setExpanded(!expanded)}
      />
    </div>
  );
}
