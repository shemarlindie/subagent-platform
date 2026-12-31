import { SendRejectedError } from "../../../src/core/shared/tasks/conversation/send-errors.ts";
import { checkWaitingLimit } from "../../../src/core/shared/tasks/conversation/waiting-limit.ts";
import type {
  Delivery,
  QueuedMessage,
  Task,
  TaskMessage,
} from "../../../src/core/shared/tasks/model.ts";
import {
  editedMessage,
  removableMessages,
  restorableMessages,
  withMessageAt,
  type QueuedEdit,
  type QueuePlacement,
} from "../../../src/core/shared/tasks/queue-state.ts";
import { composerMode } from "../../../src/panel/features/tasks/chat/chat-model.ts";

/** Queue tools the browser fixtures answer by changing the task in memory. */
export const PREVIEW_QUEUE_TOOLS = [
  "app_send_message",
  "app_resolve_steer_delivery",
  "steer_queued_message",
  "app_edit_queued_message",
  "move_queued_message",
  "remove_queued_messages",
  "restore_queued_messages",
];

/** Removed messages by ID, standing in for the rows the service keeps. */
const removed = new Map<string, QueuedMessage>();

/** Removes queued messages, remembering them for undo. */
function removeQueued(task: Task, args: Record<string, unknown>) {
  const { messages, placements } = removableMessages(
    task.queue,
    args.message_ids as string[],
  );

  for (const m of messages) removed.set(m.id, m);
  task.queue = task.queue.filter((m) => !messages.includes(m));
  if (!task.queue.length) delete task.queue_paused;

  return { ...task, removed: placements };
}

/** Puts removed messages back at their places, as the service does. */
function restoreQueued(task: Task, args: Record<string, unknown>) {
  const restoring = restorableMessages(
    removed,
    args.messages as QueuePlacement[],
  );

  checkWaitingLimit(task, restoring.length);

  for (const { m, index } of restoring) {
    task.queue = withMessageAt(task.queue, m, index);
    removed.delete(m.id);
  }

  // The preview never runs a turn, so an idle task's queue stays paused.
  if (composerMode(task) === "idle") task.queue_paused = true;

  return { ...task, restored: restoring.map(({ m }) => m.id) };
}

/**
 * Applies a queue tool to a fixture task with the service's rules, so
 * queued and steered messages, reordering, edits, removals and their undo
 * show until the preview reloads. Steers stay pending, since no worker takes
 * them. Anything that would start or stop a turn (a send to an idle task, an
 * interrupt, a resume) stays preview-only.
 */
export function previewQueueTool(
  task: Task | undefined,
  name: string,
  args: Record<string, unknown>,
) {
  if (!task) throw new Error("Task not found");
  if (name === "app_send_message") return previewSend(task, args);
  if (name === "restore_queued_messages") return restoreQueued(task, args);
  if (name === "remove_queued_messages") return removeQueued(task, args);

  const message = task.queue.find((m) => m.id === args.message_id);
  if (!message) throw new Error("That message is no longer queued.");

  if (
    name === "app_resolve_steer_delivery" &&
    message.submission === "uncertain"
  ) {
    if (args.resend) delete message.submission;
    else task.queue = task.queue.filter((m) => m.id !== message.id);

    return task;
  }

  if (name === "steer_queued_message") {
    if (message.recorded) {
      throw new Error("That steer has already been sent to the worker.");
    }

    if (composerMode(task) !== "busy") {
      throw new Error(
        "Steer a queued message while the task is busy and accepts input.",
      );
    }

    task.queue = task.queue.filter((m) => m !== message);
    if (!task.queue.length) delete task.queue_paused;

    const { delivery, recorded, ...steer } = message;
    task.pending_steers = [...task.pending_steers, steer];
  } else if (name === "app_edit_queued_message") {
    if (message.recorded) {
      throw new Error("A steer the worker already has can't be edited.");
    }

    Object.assign(message, editedMessage(message, args as QueuedEdit, "user"));
  } else {
    if (message.recorded) {
      throw new Error("A steer the worker already has stays at the front.");
    }

    const previous_index = task.queue.indexOf(message);
    const rest = task.queue.filter((m) => m !== message);
    task.queue = withMessageAt(rest, message, Number(args.index));

    return { ...task, previous_index };
  }

  return task;
}

let sent = 0;

function previewSend(task: Task, args: Record<string, unknown>) {
  const delivery = (args.delivery ?? "steer") as Delivery;
  const mode = composerMode(task);

  if (mode === "idle" || delivery === "interrupt") {
    throw new Error(
      "Design preview only. No worker or service action was executed.",
    );
  }

  if (mode === "input" && delivery === "steer") {
    throw new Error(
      "The worker is waiting for input, so it can't be steered. Answer its request, or queue the message.",
    );
  }

  try {
    checkWaitingLimit(task, 1);
  } catch (error) {
    throw new SendRejectedError((error as Error).message);
  }

  const message: TaskMessage = {
    id: `msg_preview_sent_${++sent}`,
    message: String(args.message),
    from: "user",
  };

  // Fixture tasks can share their empty lists, so replace them.
  if (delivery === "queue") {
    task.queue = [...task.queue, { ...message, delivery }];
  } else {
    task.pending_steers = [...task.pending_steers, message];
  }

  return {
    message_id: message.id,
    state: delivery === "queue" ? "queued" : "started",
    status: task.status,
  };
}
