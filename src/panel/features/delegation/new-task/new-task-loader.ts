import type { ProjectAccessRequest } from "../../../../core/shared/projects/project-access.ts";
import type {
  ManualAnswer,
  ProjectReview,
} from "../../../../core/shared/projects/project-review.ts";
import type { TaskSessionState } from "../../../app/state/session/session-state.ts";
import type {
  DelegateDialog,
  DelegateDialogRead,
  DialogReadStatus,
  NewTaskState,
  PersistedDialogDraft,
  Snapshot,
  Task,
  Worker,
} from "../../../app/state/types.ts";
import { errorMessage } from "../../../shared/utils/error-message.ts";
import {
  uploadArguments,
  type LoadedFile,
} from "../../attachments/draft-file.ts";
import {
  applyDelegateRead,
  delegateReadsReady,
  initialDelegateStatuses,
  retryDelegateStatuses,
  startDelegateReads,
  type DelegateReadContext,
  type DelegateReadResult,
} from "../delegate-reads.ts";
import type { DelegateValues } from "../delegate-values.ts";
import { delegationTarget, projectGit } from "../delegation.ts";
import {
  startTaskArguments,
  type StartDecision,
  type StartPrompt,
} from "../start-task.ts";
import { newTaskSessionId } from "./new-task-values.ts";

interface NewTaskLoaderContext extends DelegateReadContext {
  snapshot(): Snapshot;
  seedDraft(dialog: DelegateDialog, draft: PersistedDialogDraft): void;
  explicitSelection(): boolean;
  closed(): boolean;
  patch(patch: Partial<Snapshot>): void;
  tool<T>(name: string, args?: Record<string, unknown>): Promise<T>;
  addChatProjectForTask(repository: string): Promise<void>;
  /** A form's attached files, once each has loaded. */
  loadedFiles(form: "newTask" | "delegate", id: string): Promise<LoadedFile[]>;
  /** Clears the task selection, closing any open composer too. */
  leaveSelection(): void;
  /** Selects a task the composer just created, with Chat's arrival state. */
  created(task: Task, arrival: Partial<TaskSessionState>): Promise<void>;
  /** Retries the panel context read through the next refresh. */
  refresh(): void;
}

/**
 * The composer after a scope change `patch`: it follows project changes
 * within its conversation, and a different conversation closes it.
 */
export function rescopedNewTask(
  { newTask, conversation }: Snapshot,
  patch: Partial<Snapshot>,
  scope: number,
) {
  const sameChat =
    !("conversation" in patch) || patch.conversation === conversation;

  return newTask && sameChat
    ? { ...newTask, scope, startPrompt: undefined }
    : undefined;
}

/**
 * Owns the composer and Advanced form reads, retries, and task starts. Each opening or retry gets a request number, so a
 * late read for an older one is dropped.
 */
export class NewTaskLoader {
  private request = 0;

  constructor(private context: NewTaskLoaderContext) {}

  /** Shows the composer in place of the selected task and starts its reads. */
  open() {
    const current = this.context.snapshot();
    if (current.dialog || current.busy || current.newTask) return;

    this.context.leaveSelection();
    const state = this.context.snapshot();

    const newTask: NewTaskState = {
      scope: state.scopeVersion,
      request: ++this.request,
      statuses: initialDelegateStatuses(state),
    };

    this.context.patch({ newTask });
    this.load(newTask);
  }

  /** Open Advanced with its own draft and reads, including when the composer remains behind it. */
  openDelegate(
    repository?: string,
    revision?: string,
    draft?: PersistedDialogDraft,
  ) {
    const state = this.context.snapshot();

    const dialog: DelegateDialog = {
      kind: "delegate",
      scope: state.scopeVersion,
      request: ++this.request,
      ...(repository && { repository }),
      ...(revision && { revision }),
      statuses: initialDelegateStatuses(state),
    };

    if (draft) this.context.seedDraft(dialog, draft);
    this.context.patch({ dialog, formError: "" });
    this.load(dialog);
  }

  /** Refresh the retained composer after Settings saves or imports defaults. */
  reloadDefaults() {
    const { newTask } = this.context.snapshot();
    if (!newTask) return;

    const next = {
      ...applyDelegateRead(newTask, "settings", "loading"),
      request: ++this.request,
    };

    this.context.patch({ newTask: next });
    this.load(next);
  }

  /** Retry the failed dependencies on the form that issued the request. */
  retry(request: number) {
    const form = this.form(request);
    if (!form) return;
    const retry = { ...retryDelegateStatuses(form), request: ++this.request };

    this.context.patch(
      "kind" in retry ? { dialog: retry } : { newTask: retry },
    );

    this.load(retry);
    if (form.statuses.context === "error") this.context.refresh();
  }

  private form(request: number) {
    const { dialog, newTask } = this.context.snapshot();
    if (this.context.closed()) return undefined;

    if (dialog?.kind === "delegate" && dialog.request === request) {
      return dialog;
    }

    return newTask?.request === request ? newTask : undefined;
  }

  setPrompt(request: number, startPrompt?: StartPrompt) {
    const form = this.form(request);

    if (!form || form.startPrompt === startPrompt) return;

    this.context.patch(
      "kind" in form
        ? { dialog: { ...form, startPrompt } }
        : { newTask: { ...form, startPrompt } },
    );
  }

  private update(
    request: number,
    resource: DelegateDialogRead,
    status: DialogReadStatus,
    result?: DelegateReadResult,
    error?: unknown,
  ) {
    const current = this.form(request);
    if (!current) return;
    const form = applyDelegateRead(current, resource, status, result, error);

    if ("kind" in form) {
      if (delegateReadsReady(form)) {
        const settled = { ...this.context.snapshot(), ...result?.snapshot };

        const target = delegationTarget(
          settled,
          this.context.explicitSelection(),
        );

        form.repository ??= target.repository;
        form.revision ??= target.revision;
      }

      this.context.patch({ ...result?.snapshot, dialog: form });
    } else {
      this.context.patch({ ...result?.snapshot, newTask: form });
    }
  }

  /** Hands a project added from the project chip to the open composer. */
  projectAdded(repository: string) {
    const newTask = this.context.snapshot().newTask;

    if (newTask) {
      this.context.patch({ newTask: { ...newTask, addedProject: repository } });
    }
  }

  /** Records the panel context read, which the controller's refresh owns. */
  contextRead(status: DialogReadStatus, error?: unknown) {
    const { newTask, dialog } = this.context.snapshot();

    for (const form of [
      newTask,
      dialog?.kind === "delegate" ? dialog : undefined,
    ]) {
      if (form && form.statuses.context !== "ready") {
        this.update(form.request, "context", status, undefined, error);
      }
    }
  }

  /**
   * Waits for the form's files to load, registers the chat project and sends
   * the same start request from either task form.
   */
  async requestTask(
    values: DelegateValues,
    provider: string,
    form: "newTask" | "delegate",
    decision?: StartDecision,
    workers?: Worker[],
  ) {
    const state = this.context.snapshot();

    if (decision) {
      if (decision.scope !== state.scopeVersion) {
        throw new Error(
          "The project or conversation changed. Review this draft again.",
        );
      }

      return this.sendStart(decision.request, decision.scope, {
        request_id: decision.review.id,
        ...decision.answer,
      });
    }

    const choices =
      workers ?? state.projectWorkers[values.repository] ?? state.workers;

    // Waits first, so a file that fails to load stops the start before the
    // project is added.
    const files = await this.context.loadedFiles(
      form,
      newTaskSessionId(state.conversation),
    );

    const request = {
      ...startTaskArguments(
        values,
        provider,
        choices,
        state.conversation,
        projectGit(state, values.repository),
      ),
      ...uploadArguments(files),
    };

    await this.context.addChatProjectForTask(values.repository);

    return this.sendStart(request, state.scopeVersion);
  }

  private async sendStart(
    request: StartPrompt["request"],
    scope: number,
    project_answer?: ManualAnswer,
  ): Promise<Task | StartPrompt | undefined> {
    const result = await this.context.tool<
      Task | ProjectAccessRequest | { project_review: ProjectReview }
    >("start_task", project_answer ? { ...request, project_answer } : request);

    if ("review_project" in result) {
      const current = this.context.snapshot();

      if (current.scopeVersion !== scope || current.projectAccess) {
        throw new Error(result.message);
      }

      this.context.patch({
        projectAccess: { repository: result.review_project, source: "start" },
      });

      return undefined;
    }

    if ("id" in result) return result;

    return { review: result.project_review, request, scope };
  }

  /** Cancel only this review. Its form and staged files remain editable. */
  cancelReview({ request, review }: StartPrompt) {
    return this.context.tool("start_task", {
      repository: request.repository,
      description: request.description,
      project_answer: { request_id: review.id, action: "cancel" },
    });
  }

  /**
   * Start on the provider chosen by the composer, or return its review or error.
   */
  async start(
    values: DelegateValues,
    provider: string,
    composerHeight?: number,
    decision?: StartDecision,
  ): Promise<string | StartPrompt | undefined> {
    const state = this.context.snapshot();
    const newTask = state.newTask;

    if (!newTask || state.busy || this.context.closed()) return undefined;

    this.context.patch({ busy: true });
    let task: Task | StartPrompt | undefined;

    try {
      task = await this.requestTask(values, provider, "newTask", decision);
    } catch (error) {
      return errorMessage(error);
    } finally {
      this.context.patch({ busy: false });
    }

    if (this.context.closed()) return undefined;

    // The composer follows global project changes, so compare its opening scope.
    if (this.context.snapshot().scopeVersion !== newTask.scope) {
      return "The project or conversation changed while the task was starting. Check the original scope before retrying.";
    }

    if (!task || "review" in task) return task;

    // Chat's composer eases down from this box's height and takes over focus.
    await this.context.created(task, {
      composerCollapsed: false,
      composerArrival: composerHeight,
      composerFocus: true,
    });

    return undefined;
  }

  private load(form: NewTaskState | DelegateDialog) {
    startDelegateReads(this.context, form.statuses, (...update) =>
      this.update(form.request, ...update),
    );
  }
}
