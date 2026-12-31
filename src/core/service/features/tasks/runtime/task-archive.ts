import { setTimeout as delay } from "node:timers/promises";

import {
  archivable,
  archiveBlocker,
  type ArchiveResult,
} from "../../../../shared/tasks/archive.ts";
import type { Task } from "../../../../shared/tasks/model.ts";
import { logError } from "../../../platform/logging/logger.ts";
import { ArchiveStore } from "../storage/archive-store.ts";
import {
  ARCHIVE_CLEANUP_DELAY_MS,
  cleanArchivedTasks,
  worktreeToClean,
} from "./archive-cleanup.ts";
import type { Control } from "./control.ts";
import { clearQueuedMessages, commitQueue } from "./queue.ts";
import { decideDelivery } from "./steer-delivery.ts";
import { TaskChanges } from "./task-changes.ts";

type StoppedWork = { turn: number; waiting: Map<string, string> };

/** How long a result waits for provider sessions, which update one at a time. */
const SESSION_WAIT_MS = 2000;

type SessionOutcome = "updated" | "skipped" | "failed";

/** What an archive or unarchive did to the tasks, their sessions and their files. */
interface ArchiveReport extends ArchiveResult {
  /** Tasks that were already archived or unarchived, as requested. */
  unchanged: string[];
  /** Task IDs by what happened to the session the provider recorded. */
  sessions: Partial<Record<SessionOutcome | "pending", string[]>>;
  /** When cleanup starts for newly archived tasks, and the worktrees it checks. */
  cleanup?: { after: string; worktrees: string[] };
}

/** Commit local archive changes before updating provider sessions and cleaning up old archives. */
export class TaskArchives {
  readonly records: ArchiveStore;
  readonly sessions = new TaskChanges();
  private last = Promise.resolve();
  private timer?: NodeJS.Timeout;
  private sweep?: Promise<void>;

  constructor(private c: Control) {
    this.records = new ArchiveStore(c.store);
  }

  /** Catch up after a restart and run at most one sweep at a time. */
  start() {
    const clean = () => {
      this.sweep ??= cleanArchivedTasks(this.c).finally(() => {
        this.sweep = undefined;
      });
    };

    clean();
    this.timer ??= setInterval(clean, 5 * 60 * 1000).unref();
  }

  stop() {
    clearInterval(this.timer);

    return this.sweep;
  }

  /** Stop only on confirmation. A later edit or send keeps its task out of the archive. */
  async set(owner: string, ids: string[], archived: boolean, stop = false) {
    const selected = new Set(ids);
    const stopping = new Map<string, StoppedWork>();

    if (archived && stop) {
      const tasks = [...selected].map((id) => this.c.currentTask(owner, id));

      for (const task of tasks) {
        // A stop returns steers the worker hasn't taken to the queue.
        const messages = [...task.queue, ...task.pending_steers];

        stopping.set(task.id, {
          turn: task.turn,
          waiting: new Map(messages.map((m) => [m.id, m.message])),
        });
      }

      await this.c.stopTasks(tasks.filter((task) => this.c.busy(task)));
    }

    const result: ArchiveReport = {
      task_ids: [],
      unchanged: [],
      skipped: [],
      sessions: {},
    };

    const worktrees: string[] = [];

    this.c.store.transaction(() => {
      for (const id of selected) {
        const task = this.c.currentTask(owner, id);

        if (archived && !this.prepareArchive(task, stopping.get(id))) {
          const reason = archiveBlocker(task) ?? "changed";
          result.skipped.push({ task_id: id, reason });
          continue;
        }

        const changed = archived
          ? this.records.archive(task)
          : this.records.unarchive(task);

        (changed ? result.task_ids : result.unchanged).push(id);
        if (changed && worktreeToClean(task)) worktrees.push(id);
      }
    });

    if (archived && result.task_ids.length) {
      const after = new Date(Date.now() + ARCHIVE_CLEANUP_DELAY_MS);
      result.cleanup = { after: after.toISOString(), worktrees };
    }

    // A repeated request retries sessions that failed to update.
    result.sessions = await this.updateSessions(
      owner,
      [...result.task_ids, ...result.unchanged],
      archived,
    );

    return result;
  }

  /** Updates the tasks' provider sessions in order. Slow ones finish in the background. */
  private async updateSessions(
    owner: string,
    ids: string[],
    archived: boolean,
  ) {
    const outcomes = new Map<string, SessionOutcome>();

    // Apply an undo after the archive, even when both requests arrive together.
    for (const id of ids) {
      this.last = this.sessions.track(
        id,
        this.last.then(async () => {
          outcomes.set(id, await archiveSession(this.c, owner, id, archived));
        }),
      );

      void this.last.then(() => this.c.schedule());
    }

    await Promise.race([
      this.last,
      delay(SESSION_WAIT_MS, undefined, { ref: false }),
    ]);

    const sessions: ArchiveReport["sessions"] = {};

    for (const id of ids) {
      (sessions[outcomes.get(id) ?? "pending"] ??= []).push(id);
    }

    return sessions;
  }

  /** Discard only the waiting work covered by this stop, even when another task took longer to stop. */
  private prepareArchive(task: Task, before?: StoppedWork) {
    if (before && task.turn !== before.turn) return false;
    if (!before || !task.queue.length) return archivable(task);
    if (this.c.busy(task)) return false;

    if (task.queue.some((m) => before.waiting.get(m.id) !== m.message)) {
      return false;
    }

    const { store } = this.c;

    // Resolve uncertain steers before clearing the rest so Undo cannot resend them.
    const uncertain = task.queue.filter((m) => m.submission === "uncertain");

    if (uncertain.length) {
      commitQueue(store, task, () => {
        for (const message of uncertain) {
          decideDelivery(store, task, message.id, false);
        }
      });
    }

    clearQueuedMessages(store, task);

    return archivable(task);
  }
}

/**
 * Archives or unarchives one recorded provider session. Failures leave the local archive state intact.
 * `updated` covers only that session. Providers handle its child sessions.
 */
async function archiveSession(
  c: Control,
  owner: string,
  id: string,
  archived: boolean,
): Promise<SessionOutcome> {
  if (c.stopped) return "skipped";

  try {
    const t = c.store.find(id, owner, archived ? "only" : "exclude");
    const provider = t && c.providers.get(t.provider);

    // Only a session recorded on this host can be found here.
    if (
      !t?.session_id ||
      c.active.has(id) ||
      t.error_code === "execution_lost" ||
      !t.session_state_ref ||
      t.session_owner !== c.sessionOwner(t.provider) ||
      !provider?.setSessionArchived
    ) {
      return "skipped";
    }

    await provider.setSessionArchived(t, archived);

    return "updated";
  } catch (error) {
    logError("task.archive_session_failed", error, { task_id: id });

    return "failed";
  }
}
