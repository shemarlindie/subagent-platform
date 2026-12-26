import { randomUUID } from "node:crypto";

import {
  groupReviews,
  type GroupAnswer,
  type ProjectReview,
} from "../../../../shared/projects/project-review.ts";
import type { Task } from "../../../../shared/tasks/model.ts";
import { now } from "../../../../shared/time.ts";
import type { Control } from "./control.ts";
import {
  checkAnswer,
  decideProject,
  holdProject,
  prepareStart,
  retryReview,
} from "./project-decision.ts";
import type { ProjectGuard } from "./project-guard.ts";
import { recordQueued } from "./task-start.ts";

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

  async cancel(task: Task) {
    if (this.answering.has(task.id)) throw new Error(stale);
    this.c.store.transaction(() => this.interrupt(task));
    if (!task.turn) await this.c.taskData.discard(task.id);

    return task;
  }

  private load(owner: string, requests: GroupAnswer["requests"]) {
    const tasks = requests.map(({ task_id, request_id }) => {
      const task = this.c.store.get(task_id, owner);

      if (task.status !== "waiting" || task.project_review?.id !== request_id) {
        throw new Error(stale);
      }

      return task;
    });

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

    return { tasks, first };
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

    const { tasks, first } = this.load(owner, requests);

    checkAnswer(first.project_review, answer);
    for (const id of ids) this.answering.add(id);

    try {
      if (answer.action === "cancel") {
        this.c.store.transaction(() => {
          for (const task of tasks) this.interrupt(task);
        });

        await Promise.all(
          tasks
            .filter((t) => !t.turn)
            .map((t) => this.c.taskData.discard(t.id)),
        );
      } else {
        await this.release(owner, first, tasks, answer);
      }

      return {
        tasks: tasks.map((t) => ({
          task_id: t.id,
          status: t.status,
          project_review: t.project_review,
        })),
      };
    } finally {
      for (const id of ids) this.answering.delete(id);
    }
  }

  private async release(
    owner: string,
    first: Task,
    tasks: Task[],
    answer: GroupAnswer,
  ) {
    const { c } = this;
    const provider = c.providers.get(first.provider);

    if (!provider?.projectSettings) {
      throw new Error("Project settings are unavailable for this worker.");
    }

    const current = () => this.load(owner, answer.requests);
    let saved = !!first.project_review?.saved;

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
          current();
        };

        saved =
          (await decideProject(c, provider, tasks, answer, check)) || saved;

        for (const [index, t] of tasks.entries()) {
          const request = answer.requests[index];
          if (!request) throw new Error(stale);

          const live = () => {
            guard();
            this.load(owner, [request]);
          };

          try {
            const result = await prepareStart(c, provider, t, live, saved);

            c.store.transaction(() => {
              live();
              result?.check();
              c.store.save(t);
              if (result) recordQueued(c, t, result.limited);
            });

            if (result) c.startQueued(t);
          } catch (error) {
            const { first: waiting } = this.load(owner, [request]);

            // A failed sign-in does not undo this task's restricted or worktree opening.
            if (!waiting.turn && t.project_scope?.opening) {
              waiting.project_scope = t.project_scope;
            }

            holdProject(waiting, retryReview(waiting, error, saved));
            c.store.save(waiting);
            tasks[index] = waiting;
          }
        }
      });
    } catch (error) {
      c.store.transaction(() => {
        const waiting = current().tasks;

        for (const [index, task] of waiting.entries()) {
          holdProject(task, retryReview(task, error, saved));
          c.store.save(task);
          tasks[index] = task;
        }
      });
    }
  }
}
