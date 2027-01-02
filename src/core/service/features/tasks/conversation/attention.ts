import { projectWait } from "../../../../shared/projects/project-review.ts";
import { replyExcerpt } from "../../../../shared/tasks/conversation/reply.ts";
import {
  failureMessage,
  isBudgetFailure,
} from "../../../../shared/tasks/failure.ts";
import type { Task } from "../../../../shared/tasks/model.ts";
import { requestText } from "../../../../shared/tasks/pending-work.ts";
import { uncertainMessage } from "../../../../shared/tasks/queue-state.ts";
import {
  replyFrom,
  type ReplyExcerpt,
} from "../../../../shared/tasks/task-list.ts";
import { stopped } from "../../../../shared/tasks/task-status.ts";
import { blockedOnUser } from "../../../../shared/tasks/wrap-up.ts";
import type { Control } from "../runtime/control.ts";
import { followUpHeld } from "../runtime/send-acceptance.ts";
import { compactTasks } from "../storage/task-pages.ts";
import type { TaskFilters } from "../storage/task-rows.ts";

/** Why a task is listed, in the order the summary lists it. `update` is news alone. */
const attentionKinds = [
  "question",
  "permission",
  "project_review",
  "blocked",
  "failed",
  "paused",
  "update",
] as const;

type Attention = {
  kind: (typeof attentionKinds)[number];
  reason: string;
  next_step: string;
  /** The message whose earlier delivery is uncertain. */
  held_message?: { message_id: string; message: string };
};

/** The start of what the user or worker wrote, as a reason. */
export const snippet = (text: string) => replyExcerpt(text, 200);

const FOLLOW_RESPONSE = "Follow pending_response from get_task.";
const RESUME = "Ask the user whether to go on, then use resume_queue.";

/** How to release a task that a message can't move on. */
function heldStep(
  task: Task,
): Pick<Attention, "next_step" | "held_message"> | undefined {
  const uncertain = uncertainMessage(task.queue);

  if (uncertain) {
    return {
      next_step:
        "The worker may already have received held_message, so sending it again could do the work twice. Ask the user to choose in the Delegated Work panel whether to send it again.",
      held_message: {
        message_id: uncertain.id,
        message: snippet(uncertain.message),
      },
    };
  }

  if (!task.retry_pending) return undefined;

  return {
    next_step:
      task.error_code === "execution_lost"
        ? "Ask the user to check that no command is still running and whether to retry, which could run one twice. Then use resume_queue."
        : RESUME,
  };
}

/** Tells the agent how to release a task that holds its messages. */
export const heldAttention = (c: Control, task: Task) =>
  followUpHeld(task) ? { attention: waitingOn(c, task) } : {};

/** What the task can't go on without. */
export function waitingOn(
  c: Control,
  task: Task,
  reply?: ReplyExcerpt,
): Attention | undefined {
  const { project_review, pending_input } = task;

  if (project_review) {
    return {
      kind: "project_review",
      reason: projectWait,
      next_step: FOLLOW_RESPONSE,
    };
  }

  if (pending_input) {
    return {
      kind: pending_input.kind,
      reason: snippet(requestText(pending_input)),
      next_step: c.parentMayAnswer(task)
        ? FOLLOW_RESPONSE
        : "The user answers it in the panel.",
    };
  }

  const held = heldStep(task);

  if (reply && blockedOnUser(task, reply)) {
    return {
      kind: "blocked",
      reason: snippet(reply.ask ?? reply.text),
      next_step: "Follow the wrap_up ask rules of list_messages.",
      ...held,
    };
  }

  // Unlike a stop, a restart or a lost worker leaves an error to act on.
  if (
    task.status === "failed" ||
    (task.status === "interrupted" && !stopped(task))
  ) {
    return {
      kind: "failed",
      reason: snippet(failureMessage(task) ?? "The task failed."),
      next_step:
        isBudgetFailure(task.error_code) &&
        task.budget_raised_for_turn !== task.turn
          ? "Ask the user whether to raise or remove the cost limit, then call update_budget and send_message."
          : "Use send_message to continue.",
      ...held,
    };
  }

  if (task.queue_paused || held) {
    return {
      kind: "paused",
      reason: task.queue.length
        ? `Paused with ${task.queue.length} queued.`
        : "Stopped before the worker got the message.",
      next_step: RESUME,
      ...held,
    };
  }

  return undefined;
}

/**
 * The tasks that wait on something or have activity the user hasn't read, by
 * kind and then newest first. `total` counts them all, and `tasks` has the
 * first `limit`. Marks nothing as read. For one chat, `nothing_new` has its
 * other tasks, so the agent doesn't report one it last saw running as unfinished.
 */
export function attentionSummary(
  c: Control,
  owner: string,
  filters: TaskFilters,
  limit: number,
) {
  const nothingNew: Pick<Task, "id" | "title" | "status">[] = [];

  const found = c.store
    .list(owner, filters, true)
    .flatMap(({ task, reply: event, read }) => {
      const reply = replyFrom(event);
      let attention = waitingOn(c, task, reply);

      if (!attention && read?.unread) {
        // Once a new turn starts, a reply the user has read is no longer news.
        const news =
          reply?.turn === task.turn || (event && event.id > read.through)
            ? reply?.recap || reply?.text
            : undefined;

        attention = {
          kind: "update",
          reason: snippet(news || "Unread activity."),
          next_step: "Use list_messages to read it.",
        };
      }

      if (attention) return [{ id: task.id, attention }];

      const { id, title, status } = task;
      if (nothingNew.length < limit) nothingNew.push({ id, title, status });

      return [];
    })
    .sort(
      (a, b) =>
        attentionKinds.indexOf(a.attention.kind) -
        attentionKinds.indexOf(b.attention.kind),
    );

  const shown = found.slice(0, limit);
  const ids = shown.map(({ id }) => id);

  const rows = new Map(
    compactTasks(c.store, owner, ids).map((row) => [row.id, row]),
  );

  return {
    total: found.length,
    tasks: shown.map(({ id, attention }) => ({ ...rows.get(id), attention })),
    nothing_new: filters.conversation ? nothingNew : undefined,
  };
}
