import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { FormProvider, useForm, useWatch } from "react-hook-form";

import { readOnlyRole } from "../../../../core/shared/tasks/model.ts";
import {
  useController,
  useSnapshot,
} from "../../../app/state/controller-context.tsx";
import type { NewTaskState } from "../../../app/state/types.ts";
import { Button } from "../../../shared/components/button/button.tsx";
import { IconButton } from "../../../shared/components/button/icon-button.tsx";
import { FormFieldError } from "../../../shared/forms/form-field-error.tsx";
import { FormFieldHint } from "../../../shared/forms/form-field-hint.tsx";
import { AttachFilesButton } from "../../attachments/attach-files-button.tsx";
import { DraftAttachments } from "../../attachments/draft-attachments.tsx";
import { useDraftFiles } from "../../attachments/use-draft-files.ts";
import { DELEGATE_FORM_FIELDS } from "../delegate-initial-values.ts";
import { readFailure } from "../delegate-reads.ts";
import type { DelegateValues } from "../delegate-values.ts";
import { workerReady } from "../delegation.ts";
import { SandboxWarning } from "../fields/sandbox-warning.tsx";
import { WorkspaceNoteView } from "../fields/workspace-note-view.tsx";
import { useAsyncDefaults, useTaskWorker } from "../use-async-defaults.ts";
import { useProjectWorkers } from "../use-project-workers.ts";
import { useTaskSubmit } from "../use-task-submit.tsx";
import { workspaceNote } from "../workspace-note.ts";
import {
  advancedDraft,
  newTaskInitialValues,
  newTaskProjects,
  newTaskSessionId,
} from "./new-task-values.ts";
import { NewTaskOptions } from "./options/new-task-options.tsx";

type NewTaskComposerProps = { newTask: NewTaskState };

const HINT = "Enter to start · Shift + Enter for a new line";

/**
 * Starts a task from a first message, sent with Enter. The chips below the
 * message choose the project, profile, model, reasoning and permission
 * mode, and **More options** opens the Advanced task dialog with them.
 */
export function NewTaskComposer({ newTask }: NewTaskComposerProps) {
  const controller = useController();

  const scope = useSnapshot(DELEGATE_FORM_FIELDS);
  const busy = useSnapshot((state) => state.busy);

  const dialogOpen = useSnapshot((state) => Boolean(state.dialog));

  // A different conversation closes the composer, so the id stays fixed.
  const sessionId = newTaskSessionId(
    useSnapshot((state) => state.conversation),
  );

  // Read once: the draft saved on each keystroke must not render the composer.
  const [savedAtMount] = useState(
    () => controller.session.get("newTask", sessionId).draft,
  );

  const attachments = useDraftFiles("newTask", sessionId, busy);
  const choices = newTaskProjects(scope);
  const initialValues = newTaskInitialValues(newTask, scope, choices);

  const form = useForm<DelegateValues>({
    defaultValues: { ...initialValues, ...savedAtMount },
  });

  const input = useRef<HTMLTextAreaElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string>();

  // A settings refresh needs the same edits as reopening the composer.
  const edited = (key: keyof DelegateValues) =>
    key in controller.session.get("newTask", sessionId).draft;

  useAsyncDefaults(form, initialValues, edited);

  useEffect(() => {
    const { session } = controller;

    return form.subscribe({
      formState: { values: true },
      callback: ({ name, type, values }) => {
        if (!name) return;
        const { draft } = session.get("newTask", sessionId);

        // Only a user edit introduces a choice. Policy can reset an existing one.
        if (type !== "change" && !(name in draft)) return;
        const next = { ...draft, [name]: values[name as keyof DelegateValues] };

        // A permission override belongs to the profile and provider that offered it.
        if (name === "permission_mode") {
          next.profile = values.profile;
          next.model = values.model;
          next.permission_provider = values.permission_provider;
        } else if (name === "profile" || name === "permission_provider") {
          delete next.permission_mode;
          delete next.permission_provider;
        }

        session.update("newTask", sessionId, { draft: next });
      },
    });
  }, [form, controller, sessionId]);

  useEffect(() => {
    input.current?.focus({ preventScroll: true });
  }, []);

  const chosenRepository = useWatch({
    control: form.control,
    name: "repository",
  });

  // Whether there's a message, so a keystroke renders only the textarea.
  const hasMessage = useWatch({
    control: form.control,
    name: "description",
    compute: (description) => Boolean(description.trim()),
  });

  // A removed checkout or a draft from another scope needs an explicit choice.
  const checkout = choices.find((row) => row.repository === chosenRepository);
  const repository = checkout ? checkout.repository : "";

  const project = useProjectWorkers(repository);

  const worker = useTaskWorker(form, newTask.defaults, project.workers, edited);

  const { statuses, errors } = newTask;

  const reads = Object.values(statuses);
  const readiness = worker.info?.readiness;

  // The project's models decide whether the model's provider is enabled.
  const canSubmit =
    workerReady(worker) &&
    reads.every((status) => status === "ready") &&
    !project.pending &&
    !busy &&
    hasMessage &&
    Boolean(repository);

  const { submit, reviewDialog } = useTaskSubmit({
    draft: newTask,
    form,
    canSubmit,
    focusId: "new-task-message",
    async send(values, decision, setPrompt) {
      setError(undefined);

      const failure = await controller.newTasks.start(
        {
          ...values,
          repository,
          description: values.description.trim(),
          // Another project's checkout starts from its own HEAD.
          revision: repository === scope.repository ? values.revision : "HEAD",
        },
        worker.provider,
        box.current?.offsetHeight,
        decision,
      );

      if (typeof failure === "string") {
        setPrompt(undefined);
        setError(failure);
      } else {
        setPrompt(failure);
      }
    },
  });

  const keys = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;

    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submit();
    } else if (event.key === "Escape" && !form.getValues("description")) {
      event.preventDefault();
      controller.selection.back();
    }
  };

  const advanced = () => {
    const draft = advancedDraft(
      { ...form.getValues(), repository },
      (statuses.settings === "ready" && statuses.workers === "ready") ||
        edited("permission_mode"),
    );

    // The files go with the draft, replacing any an earlier form left.
    controller.session.update("delegate", sessionId, {
      files: attachments.files,
      fileErrors: undefined,
    });

    controller.run(() => controller.delegate(draft));
  };

  const { ref: messageRef, ...messageField } = form.register("description");

  const setInput = (element: HTMLTextAreaElement | null) => {
    input.current = element;
    messageRef(element);
  };

  return (
    <FormProvider {...form}>
      {/* Chat's composer layout, so sending leaves the box where Chat's will be. */}
      <form
        className="chat-composer new-task-composer"
        noValidate
        aria-busy={busy || undefined}
        onSubmit={submit}
      >
        <div className="chat-composer-body">
          <DraftAttachments attachments={attachments} disabled={busy} />
          <div className="chat-composer-input-row">
            {/* Holds the place of Chat's hide-composer caret. */}
            <span className="chat-composer-gutter" aria-hidden="true" />
            <div
              ref={box}
              className="chat-composer-box new-task-box"
              {...attachments.dropTarget}
            >
              <textarea
                id="new-task-message"
                aria-label="Task message"
                aria-describedby="new-task-hint"
                rows={2}
                maxLength={20000}
                placeholder="Describe the task."
                disabled={busy}
                {...messageField}
                ref={setInput}
                onKeyDown={keys}
              />
              <div className="new-task-box-footer">
                <NewTaskOptions
                  newTask={newTask}
                  state={scope}
                  choices={choices}
                  repository={repository}
                  project={project}
                  worker={worker}
                />
                <div className="chat-composer-actions">
                  <AttachFilesButton
                    disabled={busy}
                    onFiles={attachments.add}
                  />
                  <Button
                    variant="text"
                    className="new-task-more"
                    disabled={
                      busy ||
                      attachments.pending ||
                      dialogOpen ||
                      chosenRepository !== repository
                    }
                    onClick={advanced}
                  >
                    More options…
                  </Button>
                  <IconButton
                    label="Start task (Enter)"
                    icon="enter"
                    size={12}
                    type="submit"
                    variant="primary"
                    className="chat-icon-button"
                    aria-label="Start task"
                    disabled={!canSubmit}
                  />
                </div>
              </div>
            </div>
          </div>
          <div className="chat-composer-meta chat-composer-field-feedback">
            <FormFieldHint id="new-task-hint" message={HINT} />
          </div>
          <div className="chat-composer-field-feedback">
            <WorkspaceNoteView
              note={workspaceNote({
                git: checkout?.git,
                strategy: newTask.defaults?.task.workspace_strategy ?? "",
                readOnly: readOnlyRole(worker.profile),
              })}
            />
            <SandboxWarning
              control={form.control}
              worker={worker}
              defaults={newTask.defaults}
            />
          </div>
        </div>
        {reads.includes("error") && (
          <div
            className="form-error chat-error chat-composer-field-feedback new-task-error"
            role="alert"
          >
            <span>{readFailure(errors)}</span>
            <Button
              variant="text"
              onClick={() => controller.newTasks.retry(newTask.request)}
            >
              Retry loading
            </Button>
          </div>
        )}
        <FormFieldError
          className="chat-error chat-composer-field-feedback"
          message={readiness?.ready === false ? readiness.message : error}
        />
      </form>
      {reviewDialog}
    </FormProvider>
  );
}
