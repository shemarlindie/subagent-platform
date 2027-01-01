/**
 * Events that give the user something new to read in a task: worker messages
 * and replies, a turn's end, a task failure and a question or permission
 * request. The user's own messages never make a task unread.
 */
export const READ_EVENTS = [
  "agent.message",
  "agent.reply",
  "agent.visual",
  "task.turn_ended",
  "task.failed",
  "agent.input_required",
];

/** Whether a task has something unread, and the newest event the user had read. */
export type ReadState = { unread: boolean; through: number };

/**
 * Marks a task read through an event, or unread. Unread from an event leaves
 * earlier ones read. Without one, the read point stays.
 */
export type ReadChange =
  | { task_id: string; read: true; event_id: number }
  | { task_id: string; read: false; event_id?: number };

/**
 * What the user has now read of each changed task, and the tasks that no longer
 * exist. `next_step` tells an agent what to do about a task that stays unread.
 */
export type ReadResult = {
  tasks: (ReadState & { task_id: string; next_step?: string })[];
  skipped: string[];
};
