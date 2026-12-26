import { randomUUID } from "node:crypto";

import {
  groupReviews,
  type GroupAnswer,
  type ProjectReview,
} from "../../../../shared/projects/project-review.ts";
import type { Task } from "../../../../shared/tasks/model.ts";
import { now } from "../../../../shared/time.ts";
import type { Provider } from "../../providers/types.ts";
import type { Control } from "./control.ts";
import {
  checkAnswer,
  decideProject,
  holdProject,
  retryReview,
} from "./project-decision.ts";
import type { ProjectGuard } from "./project-guard.ts";
import { prepareStart, recordQueued } from "./task-start.ts";

type PendingReview = { task: Task; current: () => Task };

const stale =
  "The project review changed or was already answered. Reload the current requests.";

/** The task owns its wait. A group is just the requests shown together to this user. */
export class ProjectReviews {
  private answering = new Set<string>();

  constructor(
    private c: Control,
    private guard: ProjectGuard,
  ) {}

  list(owner: string, conversation?: string | null) {
    return groupReviews(
      this.c.store
        .withStatus(["waiting"])
        .filter(
          (t) =>
            t.owner === owner &&
            (!conversation || t.conversation_id === conversation),
        ),
    );
  }

  /** An approval from another request changes the prompt, never the list of starts released. */
  approvalSaved(
    owner: string,
    saved: Pick<ProjectReview, "kind" | "provider" | "repository" | "home">,
  ) {
    this.c.store.transaction(() => {
      for (const task of this.c.store.withStatus(["waiting"])) {
        const review = task.project_review;

        if (
          !review ||
          task.owner !== owner ||
          review.provider !== saved.provider ||
          review.repository !== saved.repository ||
          review.home !== saved.home ||
          review.kind !== saved.kind ||
          this.answering.has(task.id)
        ) {
          continue;
        }

        task.project_review = {
          ...review,
          kind: "continue",
          id: randomUUID(),
          group: "saved:" + review.group,
          saved: true,
          offer_servers: false,
        };

        this.c.store.save(task);
      }
    });
  }

  /** Stop the reviewed start, keeping earlier turns and their session intact. */
  private interrupt(task: Task) {
    delete task.project_review;
    delete task.waiting_reason;
    delete task.pending_start;
    task.status = "interrupted";
    task.completed_at = now();
    if (task.queue.length) task.queue_paused = true;

    if (!task.turn) {
      task.project_cancelled = true;
      this.c.attachments.cancelStart(task.id);
    } else {
      const messages = this.c.store.messages;

      for (const message of messages.unsent(task.id)) {
        messages.decide(task.id, message.id, undefined);
      }
    }

    this.c.store.save(task);
    this.c.store.event(task, "task.interrupted");
  }

  async cancel(tasks: Task[]) {
    this.c.store.transaction(() => {
      for (const task of tasks) {
        if (this.answering.has(task.id)) throw new Error(stale);
        this.interrupt(task);
      }
    });

    await Promise.all(
      tasks.filter((t) => !t.turn).map((t) => this.c.taskData.discard(t.id)),
    );
  }

  /** Recheck the original request even after preparing the task changes its review. */
  private pending(
    owner: string,
    { task_id, request_id }: GroupAnswer["requests"][number],
  ): PendingReview {
    const current = () => {
      const task = this.c.store.get(task_id, owner);

      if (task.status !== "waiting" || task.project_review?.id !== request_id) {
        throw new Error(stale);
      }

      return task;
    };

    return { task: current(), current };
  }

  async answer(owner: string, answer: GroupAnswer) {
    const { requests } = answer;
    const ids = new Set(requests.map((r) => r.task_id));

    if (
      ids.size !== requests.length ||
      requests.some((r) => this.answering.has(r.task_id))
    ) {
      throw new Error(stale);
    }

    const pending = requests.map((request) => this.pending(owner, request));
    const tasks = pending.map(({ task }) => task);
    const [first] = tasks;

    if (
      !first ||
      tasks.some(
        (t) =>
          t.project_review?.group !== first.project_review?.group ||
          t.repository !== first.repository ||
          t.provider !== first.provider,
      )
    ) {
      throw new Error(stale);
    }

    checkAnswer(first.project_review, answer);

    if (answer.action === "cancel") {
      await this.cancel(tasks);

      return {};
    }

    const { c } = this;
    const provider = c.providers.get(first.provider);

    if (!provider?.projectSettings) {
      throw new Error("Project settings are unavailable for this worker.");
    }

    let saved = !!first.project_review?.saved;
    for (const id of ids) this.answering.add(id);

    try {
      const access = await (c.projects ?? c.workspaces).access(
        first.repository,
      );

      if (access.repository !== first.repository) {
        throw new Error(
          "The checkout path changed. Restore it or cancel these requests.",
        );
      }

      await this.guard.start(access, async (guard) => {
        const check = () => {
          guard();
          for (const request of pending) request.current();
        };

        saved =
          (await decideProject(c, provider, tasks, answer, check)) || saved;

        for (const request of pending) {
          await this.release(request, provider, guard, saved);
        }
      });
    } catch (error) {
      c.store.transaction(() => {
        for (const request of pending) {
          const task = request.current();
          holdProject(task, retryReview(task, error, saved));
          c.store.save(task);
        }
      });
    } finally {
      for (const id of ids) this.answering.delete(id);
    }

    return {};
  }

  /** Once the group decision is saved, each start can succeed or fail independently. */
  private async release(
    { task, current }: PendingReview,
    provider: Provider,
    guard: () => void,
    saved: boolean,
  ) {
    const { c } = this;

    const live = () => {
      guard();
      // A user can rename this task while the provider checks sign-in.
      task.title = current().title;
    };

    try {
      const result = await prepareStart(c, provider, task, live, saved);

      c.store.transaction(() => {
        (result?.check ?? live)();
        c.store.save(task);
        if (result) recordQueued(c, task, result.limited);
      });

      if (result) c.startQueued(task);
    } catch (error) {
      const waiting = current();

      // A failed sign-in does not undo this task's restricted or worktree opening.
      if (!waiting.turn && task.project_scope?.opening) {
        waiting.project_scope = task.project_scope;
      }

      holdProject(waiting, retryReview(waiting, error, saved));
      c.store.save(waiting);
    }
  }
}
