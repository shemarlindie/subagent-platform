import type {
  TurnChanges,
  TurnFile,
} from "../../../src/core/shared/changes/turn-changes.ts";

function file(
  path: string,
  additions: number | null,
  deletions: number | null,
  status: TurnFile["status"] = "modified",
  source: TurnFile["source"] = "tool",
): TurnFile {
  return {
    path,
    additions,
    deletions,
    status,
    source,
    incomplete: additions === null,
  };
}

function summary(...files: TurnFile[]): TurnChanges {
  return {
    files,
    additions: files.reduce((n, f) => n + (f.additions ?? 0), 0),
    deletions: files.reduce((n, f) => n + (f.deletions ?? 0), 0),
  };
}

/** Summaries keyed by the turn that reported the edit, including late children. */
export const previewTurnFiles: Partial<
  Record<string, Record<number, TurnChanges>>
> = {
  "showcase-login-test": {
    1: summary(file("src/login.test.ts", 4, 2), file("src/token.ts", 2, 2)),
  },
  "preview-conversation": {
    1: summary(
      file("server/upload.test.ts", 16, 0, "added"),
      file("server/upload.ts", 11, 2),
    ),
    2: summary(file("server/upload.ts", 5, 1)),
  },
  "preview-codex-child-plan": { 1: summary(file("src/history.ts", 3, 2)) },
  "preview-edit-log": {
    1: {
      ...summary(
        file("added.txt", 1, 0, "added"),
        file("command.txt", 1, 1, "modified", "command"),
        file("deleted.txt", 0, 1, "deleted", "command"),
        file("incomplete.bin", null, null, "modified", "command"),
        file("modified.txt", 1, 1),
      ),
      unrecorded_commands: true,
    },
  },
  "preview-interrupted": {
    1: summary(file("src/panel/inspector.css", 2, 2)),
    2: summary(
      file("src/panel/inspector.tsx", 1, 0),
      file("src/panel/task-facts.tsx", 8, 0, "added"),
    ),
  },
  "preview-failed": { 1: summary(file("src/http/retry.test.ts", 3, 1)) },
  "preview-notes-plain": {
    1: {
      ...summary(file("notes.md", 2, 1)),
      unrecorded_commands: true,
      no_git: true,
    },
  },
  "preview-budget": { 1: { ...summary(), unrecorded_commands: true } },
  "preview-build": {
    1: summary(
      ...Array.from({ length: 60 }, (_, i) =>
        file(`src/build/module-${String(i + 1).padStart(2, "0")}.ts`, 3, 2),
      ),
    ),
  },
  "preview-profile": {
    1: summary(
      file("packages/api/build/stats.json", 120, 0, "added"),
      file("packages/web/build/stats.json", 52, 0, "added"),
      file("build/report.png", null, null),
    ),
  },
};
