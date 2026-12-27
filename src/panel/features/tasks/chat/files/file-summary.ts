import type {
  TurnChanges,
  TurnFile,
} from "../../../../../core/shared/changes/turn-changes.ts";
import { gitInitCommand } from "../../../projects/selectors.ts";
import type { Project } from "../../../projects/types.ts";
import type { Task } from "../../types.ts";

export const VISIBLE_FILES = 3;

const editSources = {
  tool: { icon: "file-code", label: "Tool edit" },
  command: { icon: "terminal", label: "Command edit" },
} as const;

const defaultNumbers = new Intl.NumberFormat();

export function fileNumberFormat(locale?: string) {
  if (!locale) return defaultNumbers;

  try {
    return new Intl.NumberFormat(locale);
  } catch {
    return defaultNumbers;
  }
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
function recordingNote(changes: TurnChanges, start: number, visible: number) {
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

export function fileParts(path: string) {
  const start = path.lastIndexOf("/") + 1;

  return { name: path.slice(start), folder: path.slice(0, start) };
}

function shortFolder(folder: string) {
  const path = folder.slice(0, -1);
  const parts = path.split("/");

  return parts.length > 2 ? `…/${parts.at(-1)}` : path;
}

type SummaryOptions = {
  open: boolean;
  expanded: boolean;
  start?: number;
  pageSize?: number;
  numbers?: Intl.NumberFormat;
};

export type FileSummary = ReturnType<typeof fileSummary>;
export type FileRow = ReturnType<FileSummary["row"]>;
export type CountsProps = { counts: FileRow["counts"] };

/** Compute the header once. Each host formats only the rows it draws. */
export function fileSummary(
  changes: TurnChanges,
  {
    open,
    expanded,
    start = 0,
    pageSize = changes.files.length,
    numbers = defaultNumbers,
  }: SummaryOptions,
) {
  const { files, unrecorded_commands } = changes;
  const count = files.length;
  const multiple = count > 1;
  const limit = expanded ? pageSize : VISIBLE_FILES;
  const visible = multiple && !open ? 0 : Math.min(count - start, limit);
  const remaining = Math.min(count, pageSize) - VISIBLE_FILES;
  const label = unrecorded_commands ? "known files" : "files changed";

  // Totals include hidden rows and set both column widths, including signs.
  const width = (n: number) => (n ? numbers.format(n).length + 1 : 0);
  const added = width(changes.additions);
  const deleted = width(changes.deletions);

  function columns({
    additions,
    deletions,
  }: Pick<TurnFile, "additions" | "deletions">) {
    return [
      {
        kind: "add",
        label: additions ? `+${numbers.format(additions)}` : "",
        width: added,
      },
      {
        kind: "delete",
        label: deletions ? `−${numbers.format(deletions)}` : "",
        width: deleted,
      },
    ].filter(({ width }) => width);
  }

  function row(file: TurnFile) {
    const { path, status, source, incomplete } = file;
    const { icon, label } = editSources[source];
    const { name, folder } = fileParts(path);

    return {
      name,
      folder: shortFolder(folder),
      path,
      status,
      icon,
      label,
      description: status === "modified" ? label : `${label} · ${status}`,
      counts: incomplete ? "Not recorded" : columns(file),
    };
  }

  function toggleLabel() {
    if (remaining <= 0) return;
    if (expanded) return "Show less";

    return `Show ${numbers.format(remaining)} more ${remaining === 1 ? "file" : "files"}`;
  }

  return {
    title: multiple ? `${numbers.format(count)} ${label}` : undefined,
    totals: columns(changes),
    toggle: toggleLabel(),
    note: recordingNote(changes, start, visible),
    visible,
    row,
  };
}
