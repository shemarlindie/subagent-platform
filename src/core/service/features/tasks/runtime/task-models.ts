import { isDeepStrictEqual } from "node:util";

import type { ModelChoice } from "../../../../shared/providers/types.ts";
import type { Task } from "../../../../shared/tasks/model.ts";
import { LruCache } from "../../../platform/lru-cache.ts";
import { CachedRead } from "../../providers/cached-read.ts";

type TaskRead = { read: CachedRead<ModelChoice[]>; last?: ModelChoice[] };

/**
 * The models each task's next turn is offered. They follow the settings the
 * task started with, which can differ from those new tasks use.
 */
export class TaskModels {
  private tasks = new LruCache<string, TaskRead>(32);

  constructor(
    private load: (task: Task) => Promise<ModelChoice[]>,
    private changed: (owner: string) => void,
  ) {}

  /** Reads a task's models, at most every five minutes in a turn unless a read fails. */
  async read(task: Task) {
    const entry: TaskRead = this.tasks.get(task.id) ?? {
      read: new CachedRead({ failureTtl: 0 }),
    };

    this.tasks.set(task.id, entry);

    const models = await entry.read.get(() => this.load(task), {}, [task.turn]);

    if (!isDeepStrictEqual(models, entry.last ?? [])) {
      entry.last = models;
      this.changed(task.owner);
    }

    return models;
  }

  /** The last models read, without waiting. `changed` follows if they differ now. */
  current(task: Task) {
    void this.read(task).catch(() => undefined);

    return this.tasks.get(task.id)?.last;
  }
}
