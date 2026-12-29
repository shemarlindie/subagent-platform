import type { ComposerDraftPersistence } from "../session/session-state.ts";
import { deferredSave, readString, writeString } from "./browser-storage.ts";

const PREFIX = "subagent-platform.composer.v1.";

/** Saves replies immediately so another panel can't flush them after task deletion. */
export function browserComposerDrafts(
  storage?: Storage,
): ComposerDraftPersistence & {
  flush(): void;
} {
  const pending = new Map<string, string>();
  const unsaved = new Map<string, string>();
  const save = deferredSave();
  const keyFor = (scope: string, id: string) => `${PREFIX}${scope}.${id}`;

  const read = (scope: "task" | "newTask", id: string) => {
    const key = keyFor(scope, id);

    return (
      pending.get(key) ?? unsaved.get(key) ?? readString(storage, key) ?? ""
    );
  };

  function persist(key: string, text: string) {
    if (writeString(storage, key, text) || !text) unsaved.delete(key);
    else unsaved.set(key, text);
  }

  const writePending = () => {
    for (const [key, text] of pending) persist(key, text);

    pending.clear();
  };

  return {
    read,
    write(scope, id, text) {
      const key = keyFor(scope, id);
      if (scope === "task") return persist(key, text);
      if (read(scope, id) === text) return;
      pending.set(key, text);
      save.schedule(writePending);
    },
    flush: save.flush,
  };
}
