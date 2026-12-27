import type { TurnChanges } from "../../../../../core/shared/changes/turn-changes.ts";
import { gitInitCommand } from "../../../projects/selectors.ts";
import type { Project } from "../../../projects/types.ts";
import type { Task } from "../../types.ts";

export const VISIBLE_FILES = 3;

/** A later checkout can retire the setup action on older turns. */
export function gitSetup(task: Task | undefined, projects: Project[]) {
  if (!task?.no_git) return;
  const folder = projects.find((p) => p.repository === task.repository);

  return folder?.git === "none" && !folder.missing
    ? gitInitCommand(task.repository)
    : undefined;
}

/** Empty and folded lists still need to explain what their totals leave out. */
export function recordingNote(
  changes: TurnChanges,
  visible: number,
  start = 0,
) {
  const hidden = changes.files.some(
    (file, index) =>
      file.incomplete && (index < start || index >= start + visible),
  );

  if (!changes.unrecorded_commands) {
    return hidden ? "Some file edits weren’t recorded." : undefined;
  }

  const gap = hidden
    ? "Some file and command edits may be missing."
    : "Some command edits may be missing.";

  return changes.no_git ? `This folder had no Git. ${gap}` : gap;
}

export function fileCount({ files, unrecorded_commands }: TurnChanges) {
  return unrecorded_commands
    ? `${files.length} known files`
    : `${files.length} files changed`;
}

export function moreFiles(count: number) {
  const remaining = count - VISIBLE_FILES;

  return `Show ${remaining} more ${remaining === 1 ? "file" : "files"}`;
}

/** The filename comes first. Keep the containing folder visible on long paths. */
export function fileParts(path: string) {
  const parts = path.split("/");
  const name = parts.pop();
  const directory = parts.length > 2 ? `…/${parts.at(-1)}` : parts.join("/");

  return { name, directory };
}
