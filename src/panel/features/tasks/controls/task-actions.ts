import { SendRejectedError } from "../../../../core/shared/tasks/conversation/send-errors.ts";
import type {
  BudgetRaise,
  Delivery,
} from "../../../../core/shared/tasks/model.ts";
import {
  isTimedPanelOperation,
  panelTimingCorrelation,
} from "../../../../core/shared/tasks/panel-timing.ts";
import { withFinalPeriod } from "../../../../core/shared/text.ts";
import type { Task } from "../../../app/state/types.ts";
import { quote } from "../../../app/state/undo-history.ts";
import { errorMessage } from "../../../shared/utils/error-message.ts";
import { randomId } from "../../../shared/utils/random-id.ts";
import {
  draftFileIds,
  uploadArguments,
  type LoadedFile,
} from "../../attachments/draft-file.ts";
import {
  ArchiveActions,
  type ArchiveContext,
} from "../archive/archive-actions.ts";
import { findTask } from "../list/selectors.ts";
import { PinActions, type PinContext } from "../pins/pin-actions.ts";
import { UnreadActions } from "../unread/unread-actions.ts";
import { boundedRequest } from "./bounded-request.ts";
import {
  QueueHistory,
  withEditedMessage,
  withoutQueuedMessages,
  withQueueOrder,
} from "./queue-edits.ts";
import type { TimingReporter } from "./timing-reporter.ts";

interface TaskActionContext extends ArchiveContext, PinContext {
  timing: Pick<TimingReporter, "record">;
  refresh(): Promise<void>;
  report(error: unknown): void;
  /** Drops the remembered draft of an answered question. */
  forgetQuestion(requestId: string): void;
}

/**
 * A send's retry identity. A retry resends the same attachments, even when
 * opening a file staged it since.
 */
type PendingMessageRequest = {
  request_id: string;
  delivery: Delivery;
} & ReturnType<typeof uploadArguments>;

const UNCONFIRMED_SEND =
  "Delivery could not be confirmed. Your draft is kept. Retry the same message to safely check or complete delivery.";

type RunOptions<T> = {
  /** Applies a successful write before releasing the busy state. */
  confirmed?: (result: T) => void;
  /** Resolve once the tool answers, refreshing in the background. */
  background?: boolean;
  /** Stop waiting after the bound and report this instead. */
  timeoutMessage?: string;
  /** Describes a failure for the user. Defaults to the error's message. */
  failureMessage?: (error: unknown) => string;
  /** Observes the tool call itself, which can settle after the bound. */
  track?: (call: Promise<unknown>) => void;
};

/**
 * Runs the task actions the Chat and inspector take outside any dialog. Each
 * resolves with the failure message, or nothing once it's done. Messages and
 * answers refresh in the background so confirmation never waits on panel reads.
 */
export class TaskActions {
  /** Records what the user has read, without making the panel busy. */
  readonly unread: UnreadActions;
  /** Archives and unarchives tasks, without making the panel busy. */
  readonly archive: ArchiveActions;
  /** Pins, moves and unpins tasks, without making the panel busy. */
  readonly pins: PinActions;
  private readonly queueHistory: QueueHistory;
  private readonly sendRequests = new Map<string, PendingMessageRequest>();

  constructor(private context: TaskActionContext) {
    this.unread = new UnreadActions(context);
    this.archive = new ArchiveActions(context);
    this.pins = new PinActions(context);
    this.queueHistory = new QueueHistory(context);
  }

  /** Reconciles local task changes with an accepted list. */
  settle(tasks: Task[]) {
    this.queueHistory.settle();

    return this.unread.settle(this.pins.settle(tasks));
  }

  /** Answers a worker's pending question from the task inspector. */
  async answer(
    task: Task,
    answers: Record<string, string>,
  ): Promise<string | undefined> {
    const request = task.pending_input;

    if (!request || this.context.snapshot().busy || this.context.closed()) {
      return;
    }

    this.context.patch({ busy: true });

    try {
      await this.context.tool("submit_input", {
        task_id: task.id,
        request_id: request.id,
        approved: true,
        input: { ...request.input, answers },
      });
    } catch (error) {
      return errorMessage(error);
    } finally {
      this.context.patch({ busy: false });
    }

    // The request is answered, so nothing about it needs remembering.
    this.context.forgetQuestion(request.id);
    void this.refresh();

    return undefined;
  }

  /** Resolves a permission request directly from the task's Chat card. */
  decidePermission(task: Task, approved: boolean, message?: string) {
    const request = task.pending_input;

    if (!request || request.kind !== "permission") {
      return Promise.resolve("The permission request is no longer available.");
    }

    return this.run(
      "submit_input",
      {
        task_id: task.id,
        request_id: request.id,
        approved,
        ...(message !== undefined && { message }),
      },
      { background: true },
    );
  }

  /** Applies a new task budget without starting the next turn. */
  applyBudget(task: Task, budget: BudgetRaise) {
    return this.run("app_raise_budget", { task_id: task.id, budget });
  }

  /**
   * Sends the user's message to a task, as steer, queue or interrupt.
   * `delivered` runs once the service acknowledges it: before this resolves,
   * or later when the acknowledgement arrives after the timeout.
   */
  async sendMessage(
    task: Task,
    message: string,
    delivery: Delivery,
    delivered?: () => void,
    files?: LoadedFile[],
  ) {
    // Refuse before reserving a request, so a refused send can't pin delivery.
    if (this.context.snapshot().busy || this.context.closed()) {
      return "Wait for the last action.";
    }

    const key = JSON.stringify([task.id, message, draftFileIds(files)]);

    // Preserve delivery when a task's status changes before an uncertain retry.
    const request = this.sendRequests.get(key) ?? {
      request_id: randomId(),
      delivery,
      ...uploadArguments(files),
    };

    this.sendRequests.set(key, request);

    // The call's outcome, not the bounded wait, ends the retry identity. A
    // newer request for the same text keeps its own identity.
    const release = () => {
      if (this.sendRequests.get(key) !== request) return false;
      this.sendRequests.delete(key);

      return true;
    };

    return this.run(
      "app_send_message",
      {
        task_id: task.id,
        message,
        ...request,
      },
      {
        background: true,
        timeoutMessage: UNCONFIRMED_SEND,
        // Only a rejection confirms that nothing was accepted. Any other
        // failure, such as a lost response, may follow acceptance.
        failureMessage: (error) => {
          const message = errorMessage(error);

          return error instanceof SendRejectedError ||
            message === UNCONFIRMED_SEND
            ? message
            : `${withFinalPeriod(message)} ${UNCONFIRMED_SEND}`;
        },
        track: (call) => {
          void call.then(
            () => {
              if (release()) delivered?.();
            },
            (error: unknown) => {
              if (error instanceof SendRejectedError) release();
            },
          );
        },
      },
    );
  }

  /** Stops a task's turn; `sendPending` sends its pending steers at once. */
  interruptTask(task: Task, sendPending = false) {
    return this.run(
      "interrupt_task",
      { task_id: task.id, send_pending: sendPending },
      {
        timeoutMessage:
          "The current turn is still stopping. Check its status before trying again.",
      },
    );
  }

  steerQueued(task: Task, messageId: string) {
    return this.run("app_steer_queued_message", {
      task_id: task.id,
      message_id: messageId,
    });
  }

  editQueued(task: Task, messageId: string, message: string) {
    const edit = (text: string) =>
      this.runQueue(
        task.id,
        "app_edit_queued_message",
        { message_id: messageId, message: text },
        (current, saved) => withEditedMessage(current, saved, messageId),
      );

    return this.queueHistory.change(
      task,
      () => edit(message),
      (queue) => {
        const previous = queue.find((m) => m.id === messageId)?.message;

        return (
          previous !== undefined &&
          previous !== message && {
            label: `Edited ${quote(previous)}`,
            undo: () => edit(previous),
          }
        );
      },
    );
  }

  moveQueued(task: Task, messageId: string, index: number) {
    const move = (to: number) =>
      this.runQueue(
        task.id,
        "app_move_queued_message",
        { message_id: messageId, index: to },
        withQueueOrder,
      );

    return this.queueHistory.change(
      task,
      () => move(index),
      (queue, position) => {
        const message = queue.find((m) => m.id === messageId);
        if (!message) return false;
        const from = position(message);

        return (
          from !== index && {
            label: `Moved ${quote(message.message)}`,
            undo: () => move(from),
          }
        );
      },
    );
  }

  removeQueued(task: Task, messageId: string) {
    return this.removeFromQueue(
      task,
      [messageId],
      (removed) => `Removed ${quote(removed[0]?.message ?? "")} from the queue`,
    );
  }

  resolveDelivery(task: Task, messageId: string, resend: boolean) {
    return this.run("app_resolve_steer_delivery", {
      task_id: task.id,
      message_id: messageId,
      resend,
    });
  }

  resumeQueue(task: Task) {
    return this.run("app_resume_queue", { task_id: task.id });
  }

  clearQueue(task: Task) {
    return this.removeFromQueue(
      task,
      task.queue.map((m) => m.id),
      ({ length }) =>
        length === 1
          ? "Cleared 1 queued message"
          : `Cleared ${length} queued messages`,
    );
  }

  /** Renames a task, throwing when the service refuses. */
  async rename(task: Task, title: string) {
    const rename = async (to: string) => {
      const saved = await this.context.tool<Pick<Task, "title">>(
        "app_rename_task",
        { task_id: task.id, title: to },
      );

      this.confirm(task.id, (current) => ({ ...current, title: saved.title }));
      void this.refresh();

      return saved.title;
    };

    await this.context.undo.change(
      async () => {
        const previous =
          findTask(this.context.snapshot(), task.id)?.title ?? task.title;

        return { previous, saved: await rename(title) };
      },
      ({ previous, saved }) =>
        previous === saved
          ? undefined
          : {
              // Both titles identify the change even outside the task.
              label: `Renamed ${quote(previous)} to ${quote(saved)}`,
              undo: async () => {
                await rename(previous);
              },
              redo: async () => {
                await rename(saved);
              },
            },
    );
  }

  /** Sets the next turn's speed, throwing when the service refuses. */
  async setSpeed(task: Task, speed: string) {
    await this.context.tool("app_set_task_speed", { task_id: task.id, speed });
    // The next turn may already have consumed the override.
    this.context.invalidateListReads();
    void this.refresh();
  }

  /** Applies only the confirmed fields to the row still in scope. */
  private confirm(id: string, update: (current: Task) => Task) {
    this.context.invalidateListReads();
    const { tasks } = this.context.snapshot();

    this.context.patch({
      tasks: tasks.map((row) => (row.id === id ? update(row) : row)),
    });
  }

  private refresh() {
    return this.context.refresh().catch((error) => this.context.report(error));
  }

  /**
   * Removes queued messages, which undo puts back at their places. Clearing
   * the whole queue names each message, so redo leaves later ones queued.
   * `label` names the messages still queued when the removal starts.
   */
  private removeFromQueue(
    task: Task,
    ids: string[],
    label: (removed: Task["queue"]) => string,
  ) {
    const single = ids.length === 1;
    let targets = ids;

    const remove = async () => {
      if (!targets.length) return;

      return this.runQueue(
        task.id,
        single ? "app_remove_queued_message" : "app_clear_queue",
        single ? { message_id: targets[0] } : { message_ids: targets },
        (current) => withoutQueuedMessages(current, targets),
      );
    };

    return this.queueHistory.change(task, remove, (queue, position) => {
      // Clear and Redo must skip messages an earlier change already removed.
      const removed = queue.filter((m) => ids.includes(m.id));
      if (!single) targets = removed.map((m) => m.id);
      if (!removed.length) return false;

      const messages = removed.map((m) => ({
        message_id: m.id,
        index: position(m),
      }));

      return {
        label: label(removed),
        toast: true,
        items: removed.length > 1 ? removed.map((m) => m.message) : undefined,
        undo: () =>
          this.runQueue(task.id, "app_restore_queued_messages", { messages }),
      };
    });
  }

  private runQueue(
    id: string,
    name: string,
    args: Record<string, unknown>,
    update?: (current: Task, saved: Pick<Task, "queue">) => Task,
  ) {
    const confirmed = (saved: Pick<Task, "queue">) => {
      this.queueHistory.confirm(id, saved.queue, !update);
      if (update) this.confirm(id, (current) => update(current, saved));
      else this.context.invalidateListReads();
    };

    return this.run(
      name,
      { task_id: id, ...args },
      { background: true, confirmed },
    );
  }

  /** Calls one task tool while marking the panel busy, then reloads. */
  private async run<T>(
    name: string,
    args: Record<string, unknown>,
    {
      confirmed,
      background = false,
      timeoutMessage,
      failureMessage = errorMessage,
      track,
    }: RunOptions<T> = {},
  ): Promise<string | undefined> {
    if (this.context.snapshot().busy || this.context.closed()) {
      return "Wait for the last action.";
    }

    this.context.patch({ busy: true });

    try {
      const call = this.context.tool<T>(name, args);
      // Tracking first lets it observe a prompt outcome before this resolves.
      track?.(call);

      const result = await (timeoutMessage
        ? boundedRequest(
            () => call,
            timeoutMessage,
            (durationMs, settled) => {
              if (!isTimedPanelOperation(name)) return;

              this.context.timing.record({
                operation: name,
                duration_ms: durationMs,
                ...panelTimingCorrelation(args),
                ...settled,
              });
            },
          )
        : call);

      // Releasing busy can start a waiting refresh synchronously.
      confirmed?.(result);
    } catch (error) {
      return failureMessage(error);
    } finally {
      this.context.patch({ busy: false });
    }

    const refresh = this.refresh();

    if (!background) await refresh;

    return undefined;
  }
}
