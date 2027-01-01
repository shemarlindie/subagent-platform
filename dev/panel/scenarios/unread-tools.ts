import {
  READ_EVENTS,
  type ReadChange,
  type ReadResult,
} from "../../../src/core/shared/tasks/conversation/unread.ts";
import { previewTaskEvents, previewTasks } from "./fixtures.ts";

// These start unread, so the list shows the dot and the Unread filter; the
// long conversation starts read through its middle, so Chat opens at a "New"
// divider partway down. The rest start read through their newest event.
const INITIALLY_UNREAD = new Set([
  "preview-audit",
  "preview-failed",
  "preview-question",
  "preview-input",
]);

const PARTLY_READ = "preview-long-chat";

const marks = new Map<string, { unread: boolean; through: number }>();

const newest = (taskId: string) => previewTaskEvents(taskId).at(-1)?.id ?? 0;

function initiallyRead(taskId: string) {
  if (INITIALLY_UNREAD.has(taskId)) return 0;
  const events = previewTaskEvents(taskId);

  return taskId === PARTLY_READ
    ? (events[Math.floor(events.length / 2)]?.id ?? 0)
    : newest(taskId);
}

function markFor(taskId: string) {
  const mark = marks.get(taskId) ?? {
    through: initiallyRead(taskId),
    unread: false,
  };

  marks.set(taskId, mark);

  return mark;
}

/** What the user has read of a fixture task, with the service's rules. */
export function previewReadState(taskId: string) {
  const mark = markFor(taskId);

  const latest =
    previewTaskEvents(taskId).findLast((event) =>
      READ_EVENTS.includes(event.type),
    )?.id ?? 0;

  return {
    unread: mark.unread || latest > mark.through,
    through: mark.through,
    last_activity: latest,
  };
}

/** Marks fixture tasks read or unread in memory. */
export function previewUnreadTool(args: Record<string, unknown>): ReadResult {
  const tasks = (args.changes as ReadChange[]).map((change) => {
    const { task_id, read, event_id } = change;

    if (!previewTasks.some((task) => task.id === task_id)) {
      throw new Error("Task not found");
    }

    const mark = markFor(task_id);
    const last = newest(task_id);

    if (read) mark.through = Math.max(mark.through, Math.min(event_id, last));
    else if (event_id) mark.through = Math.min(event_id - 1, last);

    mark.unread = !read;
    const { unread, through } = previewReadState(task_id);

    return { task_id, unread, through };
  });

  return { tasks, skipped: [] };
}
