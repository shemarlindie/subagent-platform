import { useCallback, useEffect, useRef } from "react";
import {
  useController as useFieldController,
  useWatch,
  type UseFormReturn,
} from "react-hook-form";

import { chooseModel } from "../../../core/shared/providers/model-errors.ts";
import { readOnlyRole } from "../../../core/shared/tasks/model.ts";
import {
  useController,
  useSnapshot,
} from "../../app/state/controller-context.tsx";
import type { DelegateDialog } from "../../app/state/types.ts";
import { Button } from "../../shared/components/button/button.tsx";
import { Presence } from "../../shared/components/motion/presence.tsx";
import { defineDialog } from "../../shared/dialogs/dialog-definition.ts";
import { DialogForm } from "../../shared/forms/dialog-form.tsx";
import { usePersistedDialogForm } from "../../shared/forms/use-persisted-dialog-form.ts";
import { errorMessage } from "../../shared/utils/error-message.ts";
import {
  DELEGATE_FORM_FIELDS,
  delegateInitialValues,
  delegateTarget,
  formDefaults,
  type DelegateScope,
} from "./delegate-initial-values.ts";
import { delegateReadsReady, fieldState } from "./delegate-reads.ts";
import type { DelegateValues } from "./delegate-values.ts";
import { taskProjects, THREAD_TASK_NOTE, workerReady } from "./delegation.ts";
import { ApprovalField } from "./fields/approval-field.tsx";
import { BudgetFields } from "./fields/budget-fields.tsx";
import { DescriptionField } from "./fields/description-field.tsx";
import { ModelFields } from "./fields/model-fields.tsx";
import { ProfileField } from "./fields/profile-field.tsx";
import { ProjectField } from "./fields/project-field.tsx";
import { RevisionField } from "./fields/revision-field.tsx";
import { WorkspaceField } from "./fields/workspace-field.tsx";
import { WorkspaceNoteView } from "./fields/workspace-note-view.tsx";
import { newTaskSessionId } from "./new-task/new-task-values.ts";
import { useAsyncDefaults, useTaskWorker } from "./use-async-defaults.ts";
import { useProjectWorkers } from "./use-project-workers.ts";
import { useTaskSubmit } from "./use-task-submit.tsx";
import { workspaceNote } from "./workspace-note.ts";

/** A checkout change resets the revision. Returning to the original target restores its revision. */
function useWorkspace(
  form: UseFormReturn<DelegateValues>,
  dialog: DelegateDialog,
  scope: DelegateScope,
  repository: string,
) {
  const previous = useRef(repository);

  const { repository: resolvedRepository, revision: resolvedRevision } =
    delegateTarget(dialog, scope);

  const { field: workspace } = useFieldController({
    control: form.control,
    name: "workspace_strategy",
  });

  const savedStrategy = dialog.defaults?.task.workspace_strategy ?? "";
  const strategy = workspace.value || savedStrategy;

  useEffect(() => {
    if (strategy === "current_repo") {
      form.setValue("revision", "HEAD");
    } else if (repository !== previous.current) {
      form.setValue(
        "revision",
        repository === resolvedRepository ? resolvedRevision : "HEAD",
      );
    }

    previous.current = repository;
  }, [strategy, repository, form, resolvedRepository, resolvedRevision]);

  return { workspace, strategy, savedStrategy } as const;
}

/** Restore edits before applying defaults that arrive after the form opens. */
function useDelegateDraft(dialog: DelegateDialog, scope: DelegateScope) {
  const controller = useController();
  const loading = !delegateReadsReady(dialog);
  const persistedDraft = useRef(controller.dialogs.draft("delegate") ?? {});

  const initialValues = delegateInitialValues({
    dialog,
    scope,
    draft: persistedDraft.current,
  });

  const form = usePersistedDialogForm<DelegateValues>(
    "delegate",
    initialValues,
    loading ? "partial" : "ready",
  );

  // Clearing another field can mark automatic defaults dirty. Track actual changes.
  const changes = useRef(new Set(Object.keys(persistedDraft.current)));

  const edited = useCallback(
    (key: keyof DelegateValues) =>
      changes.current.has(key) || form.getFieldState(key).isTouched,
    [form],
  );

  const repository = useWatch({ control: form.control, name: "repository" });

  // A late revision belongs only to the checkout that supplied it.
  if (
    initialValues.revision &&
    edited("repository") &&
    repository !== initialValues.repository
  ) {
    initialValues.revision = "HEAD";
  }

  useAsyncDefaults(form, initialValues, edited);

  useEffect(() => {
    const subscription = form.watch((values, { name, type }) => {
      if (!name) return;
      if (type === "change") changes.current.add(name);
      if (!loading || !edited(name)) return;
      const edit = { [name]: values[name] };

      // A permission override belongs to the worker that offered it.
      if (name === "permission_mode" || name === "sandbox") {
        const { profile, model, permission_provider } = values;

        Object.assign(edit, { profile, model, permission_provider });
      }

      controller.dialogs.saveDraft("delegate", edit);
    });

    return () => subscription.unsubscribe();
  }, [form, controller, loading, edited]);

  return { form, edited, loading, repository };
}

interface DelegateFormProps {
  dialog: DelegateDialog;
}

function DelegateForm({ dialog }: DelegateFormProps) {
  const controller = useController();

  const scope = useSnapshot(DELEGATE_FORM_FIELDS);

  const { busy, conversation } = useSnapshot(["busy", "conversation"]);
  const filesId = newTaskSessionId(conversation);

  // The files last as long as the form, as its draft does.
  useEffect(
    () => () => controller.session.remove("delegate", filesId),
    [controller, filesId],
  );

  const { statuses, errors } = dialog;
  const defaults = formDefaults(dialog);
  const { form, edited, loading, repository } = useDelegateDraft(dialog, scope);

  const projects = taskProjects(scope);

  // Only listed projects and the panel's own folder supply models and policy.
  const listed =
    repository === scope.repository ||
    scope.projects.some((project) => project.repository === repository);

  const catalog = listed ? repository : "";
  const project = useProjectWorkers(catalog);

  const selectedWorker = useTaskWorker(
    form,
    dialog.defaults,
    project.workers,
    edited,
  );

  const { info } = selectedWorker;

  const canSubmit =
    workerReady(selectedWorker) &&
    !loading &&
    !project.pending &&
    Boolean(repository.trim());

  const { submit, reviewDialog } = useTaskSubmit({
    draft: dialog,
    form,
    canSubmit,
    focusId: "submit",
    async send(values, decision, setPrompt) {
      const finished = await controller.submit(async () => {
        const result = await controller.newTasks
          .requestTask(
            values,
            selectedWorker.provider,
            "delegate",
            decision,
            project.workers,
          )
          .catch((error: unknown) => {
            const message = errorMessage(error);
            if (!message.includes(chooseModel)) throw error;
            form.setError("model", { message });

            return undefined;
          });

        if (!result || "review" in result) {
          setPrompt(result);

          return false;
        }

        return result;
      });

      if (!finished) setPrompt(undefined);
    },
  });

  const { workspace, strategy, savedStrategy } = useWorkspace(
    form,
    dialog,
    scope,
    repository,
  );

  const browse = useCallback(
    () =>
      controller.run(async () => {
        const repository = await controller.projects.browse("delegate");

        // Keep selection in this draft; changing panel scope would discard it.
        if (repository) {
          form.setValue("repository", repository, {
            shouldTouch: true,
            shouldValidate: true,
          });
        }
      }),
    [controller, form],
  );

  const git = projects.find((row) => row.repository === repository)?.git;
  const options = fieldState(statuses.settings, statuses.workers);

  const revisionShown = strategy !== "current_repo";

  return (
    <DialogForm
      submitLabel="Start task"
      disabled={!canSubmit}
      noValidate
      onSubmit={submit}
    >
      <Presence show={Object.values(statuses).includes("error")}>
        <div className="form-error form-field-error" role="alert">
          <span>
            {errors?.settings
              ? `Task defaults could not be loaded: ${errors.settings}`
              : "Some task options could not be loaded. See the affected field."}
          </span>
          <Button
            variant="text"
            onClick={() => controller.newTasks.retry(dialog.request)}
          >
            Retry loading
          </Button>
        </div>
      </Presence>
      <ProjectField
        form={form}
        projects={projects}
        loading={statuses.projects === "loading"}
        contextLoading={statuses.context === "loading"}
        error={errors?.projects}
        contextError={errors?.context}
        disabled={busy || statuses.projects !== "ready"}
        browseDisabled={busy || loading}
        onBrowse={browse}
        allowParent={scope.projects.some(
          (project) => project.kind === "parent",
        )}
      />
      <DescriptionField form={form} disabled={busy} />
      <div className={revisionShown ? "two task-workspace-fields" : undefined}>
        <div>
          <WorkspaceField
            field={workspace}
            value={strategy}
            status={statuses.settings}
            savedStrategy={savedStrategy}
          />
        </div>
        {revisionShown && (
          <div>
            <RevisionField
              form={form}
              {...fieldState(statuses.settings, statuses.context)}
            />
          </div>
        )}
      </div>
      <WorkspaceNoteView
        note={workspaceNote({
          git,
          strategy,
          readOnly: readOnlyRole(selectedWorker.profile),
        })}
      />
      <ProfileField
        form={form}
        readiness={info?.readiness}
        workers={scope.workers}
        error={errors?.workers}
        {...options}
      />
      <ModelFields
        key={project.access}
        catalog={catalog}
        form={form}
        worker={selectedWorker}
        defaults={defaults}
        workers={project.workers}
        settings={statuses.settings}
        disabled={options.disabled}
        workersLoading={statuses.workers === "loading" || project.pending}
      />
      <ApprovalField
        form={form}
        worker={selectedWorker}
        defaults={defaults}
        disabled={options.disabled}
        loading={options.loading || project.pending}
      />
      <BudgetFields
        form={form}
        provider={info}
        settings={statuses.settings}
        workers={statuses.workers}
      />
      {reviewDialog}
    </DialogForm>
  );
}

export const delegateDialog = defineDialog<"delegate">({
  title: () => "Advanced task",
  subtitle: (_dialog, { conversation }) =>
    conversation ? THREAD_TASK_NOTE : undefined,
  render: (dialog) => <DelegateForm dialog={dialog} />,
  initialFocus: (popup, dialog) =>
    !delegateReadsReady(dialog) || dialog.repository
      ? (popup?.querySelector<HTMLElement>("#description") ?? null)
      : null,
});
