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

function parentFolder(path: string) {
  return path.substring(0, path.lastIndexOf("/"));
}

function commonFolder(files: TurnFile[]) {
  const first = files[0];
  if (!first || files.length < 2) return "";
  const folder = parentFolder(first.path);

  return folder && files.every(({ path }) => parentFolder(path) === folder)
    ? folder
    : "";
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
export type FileLine = Pick<FileRow, "title" | "folder" | "counts">;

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
  const shared = commonFolder(files);
  const limit = expanded ? pageSize : VISIBLE_FILES;
  const visible = multiple && !open ? 0 : Math.min(count - start, limit);
  const remaining = Math.min(count, pageSize) - VISIBLE_FILES;
  const label = unrecorded_commands ? "known files" : "files changed";

  const plus = (n: number | null) => (n ? `+${numbers.format(n)}` : "");
  const minus = (n: number | null) => (n ? `−${numbers.format(n)}` : "");
  const added = plus(changes.additions);
  const deleted = minus(changes.deletions);

  // Every row reserves the columns set by the totals, even for zero counts.
  function columns(add: string, del: string) {
    return [
      { kind: "add", label: add, width: added.length },
      { kind: "delete", label: del, width: deleted.length },
    ].filter(({ width }) => width);
  }

  function row(file: TurnFile) {
    const { path, status, source, incomplete } = file;
    const { icon, label } = editSources[source];

    return {
      title: path.slice(path.lastIndexOf("/") + 1),
      folder: shared ? "" : parentFolder(path),
      path,
      status,
      icon,
      label,
      description: status === "modified" ? label : `${label} · ${status}`,
      counts: incomplete
        ? "Not recorded"
        : columns(plus(file.additions), minus(file.deletions)),
    };
  }

  function toggleLabel() {
    if (remaining <= 0) return;
    if (expanded) return "Show less";

    return `Show ${numbers.format(remaining)} more ${remaining === 1 ? "file" : "files"}`;
  }

  return {
    header: {
      title: multiple ? `${numbers.format(count)} ${label}` : "",
      folder: shared,
      counts: columns(added, deleted),
    },
    toggle: toggleLabel(),
    note: recordingNote(changes, start, visible),
    visible,
    row,
  };
}
