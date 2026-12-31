import { setTimeout as delay } from "node:timers/promises";

import { reviewDecision } from "../../../../shared/projects/review-summary.ts";
import {
  archiveBlocker,
  type ArchiveResult,
  type ArchiveSkipReason,
} from "../../../../shared/tasks/archive.ts";
import { replyExcerpt } from "../../../../shared/tasks/conversation/reply.ts";
import type { Task, TaskMessage } from "../../../../shared/tasks/model.ts";
import { requestText } from "../../../../shared/tasks/pending-work.ts";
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

/** What a stop ended for one task, so the user can hear about it and restore the messages. */
interface StoppedWork {
  task_id: string;
  /** The status before the stop, unless the task was idle. */
  status?: Task["status"];
  /** The stopped turn, if it had started. */
  turn?: number;
  /** The request the stop dismissed, as text. */
  request?: string;
  messages: RemovedMessage[];
}

/** `index` is the message's place in the queue. Without one, it can't be restored. */
type RemovedMessage = Pick<TaskMessage, "message" | "from"> & {
  message_id: string;
  index?: number;
};

/** A task's work when the stop was requested, and what the stop ended unless it failed. */
type StopRequest = {
  turn: number;
  waiting: Map<string, string>;
  stopped?: StoppedWork;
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
  /** What a stop ended, including for tasks that then stayed out of the archive. */
  stopped?: StoppedWork[];
}

const removedMessage = (m: TaskMessage): RemovedMessage => ({
  message_id: m.id,
  from: m.from,
  message: replyExcerpt(m.message, 200),
});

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

    const stopping =
      archived && stop
        ? await this.stopWork(
            [...selected].map((id) => this.c.currentTask(owner, id)),
          )
        : new Map<string, StopRequest>();

    const result: ArchiveResult = { task_ids: [], unchanged: [], skipped: [] };
    const after = new Date(Date.now() + ARCHIVE_CLEANUP_DELAY_MS).toISOString();
    const worktrees: string[] = [];

    this.c.store.transaction(() => {
      for (const id of selected) {
        const task = this.c.currentTask(owner, id);

        const reason = archived && this.prepareArchive(task, stopping.get(id));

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

    const stopped = [...stopping.values()]
      .flatMap((request) => request.stopped ?? [])
      .filter((work) => work.status || work.messages.length);

    return {
      ...result,
      sessions,
      ...(archived && result.task_ids.length
        ? { cleanup: { after, worktrees } }
        : {}),
      ...(stopped.length ? { stopped } : {}),
    };
  }

  /** Stops the tasks' work, keeping what each had so later changes can be told apart. */
  private async stopWork(tasks: Task[]) {
    const stopping = new Map<string, StopRequest>();

    for (const task of tasks) {
      // A stop returns steers the worker hasn't taken to the queue.
      const messages = [...task.queue, ...task.pending_steers];

      stopping.set(task.id, {
        turn: task.turn,
        waiting: new Map(messages.map((m) => [m.id, m.message])),
        stopped: this.stoppedWork(task),
      });
    }

    const failed = await this.c.stopTasks(
      tasks.filter((task) => this.c.busy(task)),
    );

    // A failed stop keeps only its own task out of the archive.
    for (const [id, error] of failed) {
      logError("task.archive_stop_failed", error, { task_id: id });
      delete stopping.get(id)?.stopped;
    }

    return stopping;
  }

  /** What stopping the task ends. Its queue is added once it's cleared. */
  private stoppedWork(task: Task): StoppedWork {
    const { id, project_review: review, pending_input: pending } = task;

    return {
      task_id: id,
      ...(this.c.busy(task) && { status: task.status }),
      ...(this.c.active.has(id) && { turn: task.turn }),
      ...(pending && { request: requestText(pending) }),
      ...(review && { request: reviewDecision(review).title }),
      // Cancelling a project review drops the message that was waiting for it.
      messages: review
        ? this.c.store.messages.unsent(id).map(removedMessage)
        : [],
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
   * covered by this stop, even when another task took longer to stop.
   */
  private prepareArchive(
    task: Task,
    before?: StopRequest,
  ): ArchiveSkipReason | undefined {
    const blocker = archiveBlocker(task);
    if (!before) return blocker;

    const { turn, waiting, stopped } = before;
    if (!stopped || task.turn !== turn) return blocker ?? "changed";

    if (
      !task.queue.length ||
      this.c.busy(task) ||
      task.queue.some((m) => waiting.get(m.id) !== m.message)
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

    stopped.messages.push(
      ...uncertain.map(removedMessage),
      ...task.queue.map((m, index) => ({
        ...removedMessage(m),
        // A cancelled first start can't take its messages back.
        ...(!task.project_cancelled && { index }),
      })),
    );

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
