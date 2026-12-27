import type { Task } from "../../../../shared/tasks/model.ts";
import { LruCache } from "../../../platform/lru-cache.ts";
import { fingerprint } from "./project-check.ts";

/** Keeps the worker pinned across a manual confirmation without retaining uploaded bytes. */
export class ManualStarts {
  private pending = new LruCache<
    string,
    { task: Task; draft: string; expires: number }
  >(64);

  remember(task: Task, input: unknown, host: string, id: string) {
    this.pending.set(id, {
      task,
      draft: fingerprint(host, input),
      expires: Date.now() + 15 * 60_000,
    });
  }

  cancel(owner: string, id: string) {
    const entry = this.pending.get(id);
    if (entry?.task.owner === owner) this.pending.delete(id);
  }

  take(owner: string, id: string, host: string, input: unknown) {
    const entry = this.pending.get(id);

    if (
      !entry ||
      entry.task.owner !== owner ||
      entry.expires <= Date.now() ||
      entry.draft !== fingerprint(host, input)
    ) {
      throw new Error(
        "The review expired or the draft changed. Start again to review it.",
      );
    }

    this.pending.delete(id);

    return entry.task;
  }
}
