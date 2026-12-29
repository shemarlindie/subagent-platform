import { randomUUID } from "node:crypto";

import {
  groupReviews,
  projectWait,
  type GroupAnswer,
  type ProjectReview,
} from "../../../../shared/projects/project-review.ts";
import { reviewConfirmation } from "../../../../shared/projects/review-summary.ts";
import type { InputAuthority, Task } from "../../../../shared/tasks/model.ts";
import type { Control } from "./control.ts";
import { checkAnswer, decideProject, retryReview } from "./project-decision.ts";
import type { ProjectGuard } from "./project-guard.ts";
import { interruptQueued } from "./queue.ts";
import { prepareStart, saveStart } from "./task-start.ts";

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

  /** Keep later arrivals on the same checkbox value without releasing any starts. */
  hold(task: Task, review: ProjectReview) {
    // A manual first start keeps its checkbox choice in the form.
    if (review.offer_servers && (task.created_by === "parent" || task.turn)) {
      const group = this.list(task.owner).find(
        (entry) => entry.group === review.group,
      );

      if (group?.servers_off) review.servers_off = true;
    }

    task.status = "waiting";
    task.waiting_reason = projectWait;
    task.project_review = review;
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
    delete task.pending_start;

    if (!task.turn) {
      task.project_cancelled = true;
      this.c.attachments.cancelStart(task.id);
    } else {
      const messages = this.c.store.messages;

      for (const message of messages.unsent(task.id)) {
        messages.decide(task.id, message.id, undefined);
      }
    }

    interruptQueued(this.c.store, task);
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

  /** Both the live setting and this task must delegate the decision. */
  parentDecides(task: Task) {
    const { approvals } = this.c.settings.shared(task.owner);

    return (
      task.created_by === "parent" &&
      approvals.decider === "parent_agent" &&
      !!this.c.providers.get(task.provider)?.taskPolicy.parentMayApprove(task)
    );
  }

  /** Validate an exact group once for either a checkbox update or a decision. */
  private pending(owner: string, pairs: GroupAnswer["requests"]) {
    const requests = new Map(
      pairs.map(({ task_id, request_id }) => [task_id, request_id]),
    );

    if (requests.size !== pairs.length) throw new Error(stale);

    const current = (id: string) => {
      const task = this.c.store.get(id, owner);

      if (
        task.status !== "waiting" ||
        task.project_review?.id !== requests.get(id)
      ) {
        throw new Error(stale);
      }

      return task;
    };

    const tasks = [...requests.keys()].map(current);
    const [first] = tasks;

    if (
      !first?.project_review ||
      tasks.some(
        (task) =>
          this.answering.has(task.id) ||
          task.project_review?.group !== first.project_review?.group ||
          task.repository !== first.repository ||
          task.provider !== first.provider,
      )
    ) {
      throw new Error(stale);
    }

    return { tasks, first, review: first.project_review, current };
  }

  /** Update only the displayed requests. Approval still goes through answer. */
  setServers(
    owner: string,
    requests: GroupAnswer["requests"],
    servers: boolean,
  ) {
    const { store } = this.c;

    store.transaction(() => {
      for (const task of this.pending(owner, requests).tasks) {
        const review = task.project_review;
        if (!review?.offer_servers) throw new Error(stale);

        review.servers_off = !servers;
        store.save(task);
      }
    });

    return {};
  }

  async answer(
    owner: string,
    decision: GroupAnswer,
    authority: InputAuthority = "user",
  ) {
    const { c } = this;

    const { tasks, first, review, current } = this.pending(
      owner,
      decision.requests,
    );

    const answer = { ...decision };

    // Apply the agent's answer to the checkbox already on this pending request.
    if (
      authority === "parent" &&
      answer.action === "allow" &&
      review.offer_servers
    ) {
      answer.servers ??= !tasks.some(
        (task) => task.project_review?.servers_off,
      );
    }

    for (const task of tasks) checkAnswer(task.project_review, answer);

    if (
      authority === "parent" &&
      tasks.length === 1 &&
      !this.parentDecides(first)
    ) {
      return reviewConfirmation(review, first.title, answer);
    }

    const authorize = () => {
      if (
        authority === "parent" &&
        tasks.some((task) => !this.parentDecides(task))
      ) {
        throw new Error(
          "This project review needs a user decision. Use Needs you.",
        );
      }
    };

    authorize();

    if (answer.action === "cancel") {
      await this.cancel(tasks);

      return {};
    }

    const provider = c.providers.get(first.provider);

    if (!provider?.projectSettings) {
      throw new Error("Project settings are unavailable for this worker.");
    }

    const retry = (task: Task, error: unknown) => {
      const waiting = current(task.id);

      this.hold(waiting, retryReview(task, error));
      c.store.save(waiting);
    };

    for (const task of tasks) this.answering.add(task.id);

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
        await decideProject(c, provider, tasks, answer, () => {
          guard();
          authorize();
          for (const task of tasks) current(task.id);
        });

        // The choice is shared. Startup can still fail independently for each task.
        for (const task of tasks) {
          const start = { ...task };

          try {
            const result = await prepareStart(c, provider, start, () => {
              guard();
              authorize();
              start.title = current(task.id).title;
            });

            saveStart(c, start, result);
            if (start.status === "queued") c.startQueued(start);
          } catch (error) {
            retry(task, error);
          }
        }
      });
    } catch (error) {
      authorize();

      c.store.transaction(() => {
        for (const task of tasks) retry(task, error);
      });
    } finally {
      for (const task of tasks) this.answering.delete(task.id);
    }

    return {};
  }
}
