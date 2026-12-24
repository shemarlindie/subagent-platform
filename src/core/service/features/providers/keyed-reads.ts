import { LruCache } from "../../platform/lru-cache.ts";
import { CachedRead } from "./cached-read.ts";

/** Covers the workspaces in normal concurrent use. */
const MAX_KEYS = 32;

/**
 * Share a provider read between tasks with the same key, such as a workspace
 * and its settings, keeping only the most recently read keys.
 */
export class KeyedReads<T> {
  private reads = new LruCache<string, CachedRead<T>>(MAX_KEYS);

  constructor(private failureEvent?: string) {}

  get(key: string, discover: () => Promise<T>) {
    let read = this.reads.get(key);

    if (!read) {
      const { failureEvent } = this;
      read = new CachedRead({ failureEvent, failureTtl: 30_000 });
      this.reads.set(key, read);
    }

    return read.get(discover);
  }
}
