import type {
  TurnChanges,
  TurnFile,
} from "../../../../../core/shared/changes/turn-changes.ts";
import { gitInitCommand } from "../../../projects/selectors.ts";
import type { Project } from "../../../projects/types.ts";
import type { Task } from "../../types.ts";

export const VISIBLE_FILES = 3;

type LineCounts = Pick<TurnFile, "additions" | "deletions">;

export type CountsProps = {
  counts: LineCounts;
  widths?: number[];
};

/** Reserve space for the widest value in each column, including its sign. */
export function countWidths(rows: LineCounts[]) {
  let additions = 0;
  let deletions = 0;

  for (const row of rows) {
    additions = Math.max(additions, row.additions ?? 0);
    deletions = Math.max(deletions, row.deletions ?? 0);
  }

  return [additions, deletions].map((value) =>
    value ? String(value).length + 1 : 0,
  );
}

export function countColumns({
  counts: { additions, deletions },
  widths,
}: CountsProps) {
  return [
    {
      kind: "add",
      label: additions ? `+${additions}` : "",
      width: widths?.[0],
    },
    {
      kind: "delete",
      label: deletions ? `−${deletions}` : "",
      width: widths?.[1],
    },
  ].filter(({ label, width }) => label || width);
}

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

export function fileParts(path: string) {
  const start = path.lastIndexOf("/") + 1;

  return { name: path.slice(start), folder: path.slice(0, start) };
}
