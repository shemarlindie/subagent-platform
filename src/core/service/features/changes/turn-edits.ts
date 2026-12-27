import { and, eq } from "drizzle-orm";

import type { TurnFile } from "../../../shared/changes/turn-changes.ts";
import type { Task } from "../../../shared/tasks/model.ts";
import { logError } from "../../platform/logging/logger.ts";
import type { FileEdit } from "../providers/types.ts";
import { taskKey } from "../tasks/storage/schema.ts";
import type { Store } from "../tasks/storage/store.ts";
import { composeHunks } from "./compose.ts";
import { changePath } from "./paths.ts";
import { turnFiles } from "./schema.ts";

type NetEdit = {
  created: boolean;
  deleted: boolean;
  source: FileEdit["source"];
  hunks: FileEdit["hunks"] | null;
};

/** An unreadable path must not discard the rest of a worker's edits. */
function recordedPath(task: Task, file?: string) {
  if (!task.workspace) return;
  if (file === undefined) return "";

  try {
    return changePath(task.workspace, file);
  } catch (error) {
    logError("provider.file_edit_record_failed", error, { task_id: task.id });

    return;
  }
}

/** Null means a gap in this turn. A later patch cannot recover the missing edit. */
function mergeHunks(
  previous: NetEdit["hunks"] | undefined,
  edit: FileEdit | undefined,
  created: boolean,
) {
  if (!edit || previous === null) return null;

  try {
    return composeHunks(previous ?? [], edit.hunks, created);
  } catch {
    return null;
  }
}

function status({ created, deleted }: NetEdit): TurnFile["status"] {
  if (deleted) return "deleted";

  return created ? "added" : "modified";
}

function counts(hunks: NetEdit["hunks"]) {
  if (!hunks) return { additions: null, deletions: null };
  let additions = 0;
  let deletions = 0;

  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      if (line.startsWith("+")) additions++;
      if (line.startsWith("-")) deletions++;
    }
  }

  return { additions, deletions };
}

/**
 * One provider execution, including any follow-ups sharing its children.
 * Only the live execution needs hunks. Persist each net count immediately
 * so a restart can still show the interrupted turn's edits.
 */
export class TurnEdits {
  private turns = new Map<
    number,
    { noGit: boolean; files: Map<string, NetEdit> }
  >();

  constructor(
    private store: Store,
    private task: Task,
  ) {
    this.begin();
  }

  begin() {
    this.turns.set(this.task.turn, {
      noGit: !!this.task.no_git,
      files: new Map(),
    });
  }

  record(edit: FileEdit, turn = this.task.turn) {
    this.write(turn, edit.path, edit.source, edit);
  }

  unrecorded(
    path?: string,
    source: FileEdit["source"] = "command",
    turn = this.task.turn,
  ) {
    this.write(turn, path, source);
  }

  private write(
    turn: number,
    file: string | undefined,
    source: FileEdit["source"],
    edit?: FileEdit,
  ) {
    const { task, store } = this;
    const recording = this.turns.get(turn);
    if (!recording) return;
    const path = recordedPath(task, file);
    if (path === undefined) return;
    const old = recording.files.get(path);
    if (!path && old) return;
    const created = old?.created ?? !!edit?.created;

    const net: NetEdit = {
      created,
      deleted: edit ? !!edit.deleted : !!old?.deleted,
      source: old?.source === "command" ? "command" : source,
      hunks: mergeHunks(old?.hunks, edit, created),
    };

    // Reverting an edit must restore both the file's existence and its contents.
    const reverted =
      net.hunks !== null &&
      (created ? net.deleted : !net.deleted && !net.hunks.length);

    store.recordEffect(() => {
      const { orm } = store.database;
      const key = taskKey(task.id);

      if (reverted) {
        orm
          .delete(turnFiles)
          .where(
            and(
              eq(turnFiles.task_key, key),
              eq(turnFiles.turn, turn),
              eq(turnFiles.path, path),
            ),
          )
          .run();
      } else {
        const row = {
          task_key: key,
          turn,
          path,
          source: net.source,
          status: status(net),
          ...counts(net.hunks),
          no_git: path ? null : recording.noGit,
        } as const;

        orm
          .insert(turnFiles)
          .values(row)
          .onConflictDoUpdate({
            target: [turnFiles.task_key, turnFiles.turn, turnFiles.path],
            set: row,
          })
          .run();
      }

      store.database.afterCommit(() => {
        if (reverted) recording.files.delete(path);
        else recording.files.set(path, net);
      });

      // A published reply needs a new cursor even when its last edit was reverted.
      if (task.root_finished_at || turn !== task.turn) {
        store.event(task, "task.files_updated", { service_turn: turn });
      }
    });
  }
}
