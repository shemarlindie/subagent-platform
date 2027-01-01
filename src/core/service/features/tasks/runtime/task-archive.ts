import { setTimeout as delay } from "node:timers/promises";

import {
  archiveBlocker,
  type ArchiveResult,
  type ArchiveSkipReason,
} from "../../../../shared/tasks/archive.ts";
import { replyExcerpt } from "../../../../shared/tasks/conversation/reply.ts";
import type { QueuedMessage, Task } from "../../../../shared/tasks/model.ts";
import type { QueuePlacement } from "../../../../shared/tasks/queue-state.ts";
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

/** The messages a stop removed from a task's queue and their places, with long text cut. */
type RemovedMessages = {
  task_id: string;
  messages: (QueuePlacement & Pick<QueuedMessage, "message" | "from">)[];
};

/** How long a result waits for provider sessions, which update one at a time. */
const SESSION_WAIT_MS = 2000;

type SessionOutcome = "updated" | "skipped" | "failed";

/** What an archive or unarchive did to the tasks, their sessions and their files. */
interface ArchiveReport extends ArchiveResult {
  /** Task IDs by what happened to the session the provider recorded. */
  sessions: Partial<Record<SessionOutcome | "pending", string[]>>;
  /** When cleanup starts for newly archived tasks, and the worktrees it checks. */
  cleanup?: { after: string; worktrees: string[] };
  removed?: RemovedMessages[];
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

  /** Stop only when the user asked to. A later edit or send keeps its task out of the archive. */
  async set(
    owner: string,
    ids: string[],
    archived: boolean,
    stop = false,
  ): Promise<ArchiveReport> {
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

    const result: ArchiveResult = { task_ids: [], unchanged: [], skipped: [] };
    const after = new Date(Date.now() + ARCHIVE_CLEANUP_DELAY_MS).toISOString();
    const worktrees: string[] = [];
    const removed: RemovedMessages[] = [];

    this.c.store.transaction(() => {
      for (const id of selected) {
        const task = this.c.currentTask(owner, id);

        const reason =
          archived && this.prepareArchive(task, removed, stopping.get(id));

        if (reason) {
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

    // A repeated request retries sessions that failed to update.
    const sessions = await this.updateSessions(
      owner,
      [...result.task_ids, ...result.unchanged],
      archived,
    );

    return {
      ...result,
      sessions,
      ...(archived && result.task_ids.length
        ? { cleanup: { after, worktrees } }
        : {}),
      ...(removed.length ? { removed } : {}),
    };
  }

  /** Updates the tasks' provider sessions in order. Slow ones finish in the background. */
  private async updateSessions(
    owner: string,
    ids: string[],
    archived: boolean,
  ) {
    if (!ids.length) return {};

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

    return { ...Object.groupBy(ids, (id) => outcomes.get(id) ?? "pending") };
  }

  /**
   * Returns why the task can't be archived. Discard only the waiting work
   * covered by this stop, even when another task took longer to stop, and add
   * its queue to `removed`.
   */
  private prepareArchive(
    task: Task,
    removed: RemovedMessages[],
    before?: StoppedWork,
  ): ArchiveSkipReason | undefined {
    const blocker = archiveBlocker(task);
    if (before && task.turn !== before.turn) return blocker ?? "changed";

    if (
      !before ||
      !task.queue.length ||
      this.c.busy(task) ||
      task.queue.some((m) => before.waiting.get(m.id) !== m.message)
    ) {
      return blocker;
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

    const messages = task.queue.map(({ id, message, from }, index) => ({
      message_id: id,
      index,
      message: replyExcerpt(message, 200),
      from,
    }));

    if (messages.length) removed.push({ task_id: task.id, messages });
    clearQueuedMessages(store, task);

    return archiveBlocker(task);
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
