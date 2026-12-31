import {
  archiveBlocker,
  type ArchiveResult,
} from "../../../src/core/shared/tasks/archive.ts";
import type { Task } from "../../../src/core/shared/tasks/model.ts";

// Cover both Other archived tasks and a registered checkout's archive.
const archived = new Map([
  ["preview-legacy-archived", "2026-12-05T15:39:00.000Z"],
  ["preview-mobile-archived", "2026-12-05T15:40:00.000Z"],
  ["preview-docs-archived", "2026-12-05T15:42:00.000Z"],
]);

/** When a fixture task was archived, until the preview reloads. */
export const previewArchivedAt = (taskId: string) => archived.get(taskId);

/**
 * Archives or unarchives fixture tasks with the service's rules. With `stop`,
 * it archives tasks with pending work as if they had stopped.
 */
export function previewArchiveTool(
  tasks: Task[],
  args: Record<string, unknown>,
) {
  const listed = (args.task_ids as unknown[]).map((id) => {
    const task = tasks.find((item) => item.id === id);
    if (!task) throw new Error("Task not found");

    return task;
  });

  const archiving = !!args.archived;
  const result: ArchiveResult = { task_ids: [], unchanged: [], skipped: [] };

  for (const task of listed) {
    const { id } = task;
    const reason = archiving && !args.stop && archiveBlocker(task);

    if (reason) {
      result.skipped.push({ task_id: id, reason });
    } else if (archived.has(id) === archiving) {
      result.unchanged.push(id);
    } else {
      if (archiving) archived.set(id, new Date().toISOString());
      else archived.delete(id);

      result.task_ids.push(id);
    }
  }

  return result;
}
