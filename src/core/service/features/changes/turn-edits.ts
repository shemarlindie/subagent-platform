import { and, eq } from "drizzle-orm";

import type { TurnFile } from "../../../shared/changes/turn-changes.ts";
import type { Task } from "../../../shared/tasks/model.ts";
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
  incomplete: boolean;
  hunks: FileEdit["hunks"];
};

/** An incomplete file stays incomplete even if a later edit has a usable patch. */
export function mergeRow(
  old: NetEdit | undefined,
  edit?: FileEdit,
  unrecordedSource: FileEdit["source"] = "command",
): NetEdit {
  const created = old?.created ?? !!edit?.created;
  const deleted = edit ? !!edit.deleted : (old?.deleted ?? false);

  const source =
    old?.source === "command" ? "command" : (edit?.source ?? unrecordedSource);

  let hunks: FileEdit["hunks"] = [];
  let incomplete = !edit || !!old?.incomplete;

  if (edit && !incomplete) {
    try {
      hunks = composeHunks(old?.hunks ?? [], edit.hunks, created);
    } catch {
      incomplete = true;
    }
  }

  return { created, deleted, source, incomplete, hunks };
}

function status({ created, deleted }: NetEdit): TurnFile["status"] {
  if (created) return "added";

  return deleted ? "deleted" : "modified";
}

function counts({ hunks, incomplete }: NetEdit) {
  if (incomplete) return { additions: null, deletions: null };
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
    if (edit.hunks.length) this.write(turn, edit.path, edit.source, edit);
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
    if (!task.workspace || !recording) return;
    const path = file === undefined ? "" : changePath(task.workspace, file);
    if (path === undefined) return;
    const old = recording.files.get(path);
    if (!path && old) return;
    const net = mergeRow(old, edit, source);

    const reverted =
      !net.incomplete && (!net.hunks.length || (net.created && net.deleted));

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
          ...counts(net),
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
