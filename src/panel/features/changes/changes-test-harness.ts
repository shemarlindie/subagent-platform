import { parseFileDiff } from "./changed-files.ts";
import type {
  ChangeList,
  FileDiff,
  FileDiffsState,
  ListedChange,
} from "./types.ts";

export const taskId = "task-1";

/** A listed edit replacing one line. */
export const listedChange = (path: string): ListedChange => ({
  path,
  status: "modified",
  additions: 1,
  deletions: 1,
  source: "tool",
  incomplete: false,
  signature: path,
  hunks: 1,
  lines: 2,
});

export const modified = (path: string, line = "new") =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-old\n+${line}\n`;

/** The diffs read for a list, each ready unless given as a read state. */
export function diffs(
  list: ChangeList,
  files: Record<string, string | FileDiff>,
): FileDiffsState {
  return {
    task: taskId,
    scope: list.scope,
    revision: list.revision,
    files: new Map(
      Object.entries(files).map(([path, diff]) => [
        path,
        typeof diff === "string"
          ? { status: "ready", diff: parseFileDiff(diff) }
          : diff,
      ]),
    ),
  };
}
