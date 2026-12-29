import { randomId } from "../../../shared/utils/random-id.ts";
import type { ComposerDraftPersistence } from "../session/session-state.ts";
import { deferredSave, readString, writeString } from "./browser-storage.ts";

const PREFIX = "subagent-platform.composer.v1.";
const PENDING = PREFIX + "pending.";

/** Cancel other panels' queued writes, even when a panel misses storage events. */
function cancelWrites(storage: Storage | undefined, keys: Set<string>) {
  if (!storage) return;

  try {
    // Removing an item can change the order of the remaining keys.
    const markers = Array.from({ length: storage.length }, (_, i) =>
      storage.key(i),
    );

    for (const marker of markers) {
      if (
        marker?.startsWith(PENDING) &&
        keys.has(storage.getItem(marker) ?? "")
      ) {
        storage.removeItem(marker);
      }
    }
  } catch {
    // Storage can be disabled.
  }
}

/** Keeps message text private to this browser, with a flush before page teardown. */
export function browserComposerDrafts(
  storage?: Storage,
): ComposerDraftPersistence & {
  flush(): void;
} {
  const pending = new Map<string, { text: string; marker?: string }>();
  const save = deferredSave();
  const keyFor = (scope: string, id: string) => `${PREFIX}${scope}.${id}`;

  const read = (scope: "task" | "newTask", id: string) => {
    const key = keyFor(scope, id);

    return pending.get(key)?.text ?? readString(storage, key) ?? "";
  };

  const writePending = () => {
    for (const [key, { text, marker }] of pending) {
      if (text && marker && readString(storage, marker) !== key) continue;
      writeString(storage, key, text);

      if (!marker) continue;

      // Deletion can race the write in another window.
      if (text && readString(storage, marker) !== key) {
        writeString(storage, key);
      }

      writeString(storage, marker);
    }

    pending.clear();
  };

  return {
    read,
    write(scope, id, text) {
      if (read(scope, id) === text) return;
      const key = keyFor(scope, id);
      let marker = pending.get(key)?.marker;

      // Each panel owns its queued edit. A first edit has no saved text yet.
      if (scope === "task" && text && !marker) {
        marker = PENDING + randomId();
        writeString(storage, marker, key);
      }

      pending.set(key, { text, marker });
      save.schedule(writePending);
    },
    deleteTasks(ids) {
      const keys = new Set(ids.map((id) => keyFor("task", id)));
      cancelWrites(storage, keys);

      for (const key of keys) {
        pending.delete(key);
        writeString(storage, key);
      }
    },
    flush: save.flush,
  };
}
