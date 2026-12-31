import { pendingWork } from "./pending-work.ts";

/**
 * Why an archive left a task alone. `changed` means it finished a new turn, or
 * its stop failed, while an archive was stopping its work.
 */
export type ArchiveSkipReason =
  "busy" | "waiting_for_input" | "messages_waiting" | "changed";

/**
 * The tasks an archive or unarchive changed, those already as requested and
 * those it skipped.
 */
export type ArchiveResult = {
  task_ids: string[];
  unchanged: string[];
  skipped: { task_id: string; reason: ArchiveSkipReason }[];
};

/**
 * The pending work that keeps a task from being archived as it is. Archiving
 * the task can stop that work first, which the user asks for in the chat or
 * confirms in the panel.
 */
export function archiveBlocker(
  task: Parameters<typeof pendingWork>[0],
): ArchiveSkipReason | undefined {
  const pending = pendingWork(task);

  if (!pending) return;

  // A project review waits without a pending input.
  if (task.pending_input || task.status === "waiting") {
    return "waiting_for_input";
  }

  return pending.turn ? "busy" : "messages_waiting";
}

/** Whether a task can be archived as it is, with no pending work. */
export const archivable = (task: Parameters<typeof archiveBlocker>[0]) =>
  !archiveBlocker(task);
