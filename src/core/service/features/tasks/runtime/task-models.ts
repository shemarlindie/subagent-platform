import { isDeepStrictEqual } from "node:util";

import type { ModelChoice } from "../../../../shared/providers/types.ts";
import { taskFolder, type Task } from "../../../../shared/tasks/model.ts";
import { LruCache } from "../../../platform/lru-cache.ts";
import { KeyedReads } from "../../providers/keyed-reads.ts";

/**
 * The models each task's next turn is offered. They follow the settings the
 * task started with, which can differ from those new tasks use.
 */
export class TaskModels {
  private reads = new KeyedReads<ModelChoice[]>();
  private last = new LruCache<string, ModelChoice[]>(32);

  constructor(
    private load: (task: Task) => Promise<ModelChoice[]>,
    private changed: (owner: string) => void,
  ) {}

  /** Reads a task's models, at most every five minutes until its turn, folder or trust changes. */
  async read(task: Task) {
    if (task.project_review) return [];
    const { id, turn } = task;
    const last = this.last;

    const models = await this.reads.get(
      JSON.stringify([id, turn, taskFolder(task), task.project_scope]),
      () => this.load(task),
    );

    if (last !== this.last) return [];

    if (!isDeepStrictEqual(models, this.last.get(id) ?? [])) {
      this.last.set(id, models);
      this.changed(task.owner);
    }

    return models;
  }

  /** Rereads each task's models when next asked. */
  clear() {
    this.reads.clear();
    this.last = new LruCache(32);
  }

  /** The last models read, without waiting. `changed` follows if they differ now. */
  current(task: Task) {
    if (task.project_review) return undefined;
    void this.read(task).catch(() => undefined);

    return this.last.get(task.id);
  }
}
