import { SendRejectedError } from "../../../../core/shared/tasks/conversation/send-errors.ts";
import type {
  Delivery,
  TaskView,
} from "../../../../core/shared/tasks/model.ts";
import {
  isTimedPanelOperation,
  panelTimingCorrelation,
} from "../../../../core/shared/tasks/panel-timing.ts";
import type {
  QueueMove,
  QueuePlacement,
  QueueRemoval,
  QueueRestore,
  QueueState,
} from "../../../../core/shared/tasks/queue-state.ts";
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
import { PinActions } from "../pins/pin-actions.ts";
import { UnreadActions } from "../unread/unread-actions.ts";
import { boundedRequest } from "./bounded-request.ts";
import { permissionResponse } from "./permission-response.ts";
import {
  changeQueue,
  withEditedMessage,
  withoutQueuedMessages,
  withQueueOrder,
} from "./queue-edits.ts";
import { refreshTasks } from "./task-batches.ts";
import type { TimingReporter } from "./timing-reporter.ts";

interface TaskActionContext extends ArchiveContext {
  timing: Pick<TimingReporter, "record">;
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
  private readonly sendRequests = new Map<string, PendingMessageRequest>();

  constructor(private context: TaskActionContext) {
    this.unread = new UnreadActions(context);
    this.archive = new ArchiveActions(context);
    this.pins = new PinActions(context);
  }

  /** Reconciles local task changes with an accepted list. */
  settle(tasks: Task[]) {
    return this.unread.settle(this.pins.settle(this.archive.settle(tasks)));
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

    return this.run(
      "respond",
      { task_id: task.id, request_id: request.id, type: "question", answers },
      {
        background: true,
        confirmed: () => this.context.forgetQuestion(request.id),
      },
    );
  }

  /** Resolves a permission request directly from the task's Chat card. */
  decidePermission(task: Task, approved: boolean, message?: string) {
    const request = task.pending_input;

    if (!request || request.kind !== "permission") {
      return Promise.resolve("The permission request is no longer available.");
    }

    return this.run(
      "respond",
      permissionResponse(task.id, request.id, approved, message),
      { background: true },
    );
  }

  applyCostLimit(task: Task, limit: number | null) {
    return this.run("update_budget", {
      task_id: task.id,
      budget: { max_cost_usd: limit },
    });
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
    return this.run("steer_queued_message", {
      task_id: task.id,
      message_id: messageId,
    });
  }

  /** Changes a queued message from the text the user saw, unless it changed since. */
  editQueued(task: Task, messageId: string, previous: string, message: string) {
    const edit = (from: string, to: string) =>
      this.runQueue(
        task.id,
        "app_edit_queued_message",
        { message_id: messageId, previous: from, message: to },
        (current, saved) => withEditedMessage(current, saved.queue, messageId),
      );

    return changeQueue(this.context, task, () => edit(previous, message), {
      changed: () => previous !== message,
      label: () => `Edited ${quote(previous)}`,
      undo: () => edit(message, previous),
    });
  }

  moveQueued(task: Task, messageId: string, index: number) {
    const text = task.queue.find((m) => m.id === messageId)?.message ?? "";
    let target = index;
    let moved = false;

    // Each step sends the message back to where the last one found it.
    const move = () =>
      this.runQueue<QueueMove>(
        task.id,
        "move_queued_message",
        { message_id: messageId, index: target },
        (current, saved) => withQueueOrder(current, saved.queue),
        ({ queue, previous_index }) => {
          moved = queue[previous_index]?.id !== messageId;
          target = previous_index;
        },
      );

    return changeQueue(this.context, task, move, {
      changed: () => moved,
      label: () => `Moved ${quote(text)}`,
      undo: move,
    });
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
      const saved = await this.context.tool<TaskView>("app_rename_task", {
        task_id: task.id,
        title: to,
      });

      this.confirm(saved, (current) => ({ ...current, title: saved.title }));
      void refreshTasks(this.context);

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
    void refreshTasks(this.context);
  }

  /** A newer row already includes the write. Timestamps can tie, so merge only confirmed fields. */
  private confirm(
    saved: Pick<TaskView, "id" | "updated_at">,
    update: (current: Task) => Task,
  ) {
    this.context.invalidateListReads();
    const { tasks } = this.context.snapshot();

    this.context.patch({
      tasks: tasks.map((row) =>
        row.id !== saved.id || row.updated_at > saved.updated_at
          ? row
          : update(row),
      ),
    });
  }

  /**
   * Removes queued messages, which undo puts back at their places. Each step
   * covers only the messages the service says the step before it changed.
   */
  private removeFromQueue(
    task: Task,
    ids: string[],
    label: (removed: Task["queue"]) => string,
  ) {
    let targets = ids;
    let removed: QueuePlacement[] = [];
    const messages = () => task.queue.filter((m) => targets.includes(m.id));

    const remove = async () => {
      const error = await this.runQueue<QueueRemoval>(
        task.id,
        "remove_queued_messages",
        { message_ids: targets },
        (current) => withoutQueuedMessages(current, targets),
        (saved) => {
          removed = saved.removed;
        },
      );

      if (error) return error;
      if (!removed.length) return "Those messages are no longer queued.";
      targets = removed.map((m) => m.message_id);

      return undefined;
    };

    const restore = async () => {
      let restored: string[] = [];

      const error = await this.runQueue<QueueRestore>(
        task.id,
        "restore_queued_messages",
        { messages: removed },
        undefined,
        (saved) => {
          restored = saved.restored;
        },
      );

      if (error) return error;
      if (!restored.length) return "Those messages were already restored.";
      targets = restored;

      return undefined;
    };

    return changeQueue(this.context, task, remove, {
      label: () => label(messages()),
      items: () =>
        targets.length > 1 ? messages().map((m) => m.message) : undefined,
      toast: true,
      undo: restore,
    });
  }

  /** `received` gets the reply even when the task has left the list. */
  private runQueue<T extends QueueState = QueueState>(
    id: string,
    name: string,
    args: Record<string, unknown>,
    update?: (current: Task, saved: T) => Task,
    received?: (saved: T) => void,
  ) {
    const confirmed = (saved: T) => {
      received?.(saved);

      this.confirm(saved, (current) =>
        update ? update(current, saved) : current,
      );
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

    const refresh = refreshTasks(this.context);

    if (!background) await refresh;

    return undefined;
  }
}
