/** In-flight resource changes that hold a task against startup and deletion. */
export class TaskChanges {
  private pending = new Map<string, Promise<unknown>>();

  has(id: string) {
    return this.pending.has(id);
  }

  /** Hold the task until this resource change settles. */
  track<T>(id: string, change: Promise<T>) {
    const result = change.finally(() => {
      if (this.pending.get(id) === result) this.pending.delete(id);
    });

    this.pending.set(id, result);

    return result;
  }

  async settle(ids: Iterable<string> = this.pending.keys()) {
    for (const id of [...ids]) await this.pending.get(id)?.catch(() => {});
  }
}
