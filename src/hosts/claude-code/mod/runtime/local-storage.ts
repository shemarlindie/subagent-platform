import { parsePersistedDialogs } from "../../../../panel/app/state/persistence/dialog-persistence.ts";
import {
  DIALOG_STORAGE_KEY,
  hostUiState,
  readDialogStack,
  type DialogStore,
  type SavedDialogStack,
} from "../../../../panel/app/view-state.ts";
import { isRecord } from "../../../../panel/shared/utils/is-record.ts";
import type { HostStorage } from "./host.ts";

const PREFIX = "panel:";
const DIALOG = PREFIX + DIALOG_STORAGE_KEY;

/** Read from memory and write only the keys this session changes, in order. */
export async function paneStorage(host: HostStorage) {
  const values = new Map<string, string>();

  const report = (error: unknown) => {
    host.log(`Panel storage unavailable: ${String(error)}`);
  };

  await Promise.all(
    ((await host.storedKeys().catch(report)) ?? []).map(async (key) => {
      if (!key.startsWith(PREFIX) || key === DIALOG) return;
      const value = await host.load(key).catch(report);

      if (typeof value === "string") {
        values.set(key.slice(PREFIX.length), value);
      }
    }),
  );

  let pending = Promise.resolve();

  const enqueue = (write: () => Promise<void>) => {
    pending = pending.then(write).catch(report);
  };

  const storage: Storage = {
    get length() {
      return values.size;
    },
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem(key, value) {
      values.set(key, value);
      enqueue(() => host.save(PREFIX + key, value));
    },
    removeItem(key) {
      if (values.delete(key)) enqueue(() => host.forget(PREFIX + key));
    },
    clear() {
      for (const key of values.keys()) storage.removeItem(key);
    },
  };

  const saved = await host.readVersioned(DIALOG).catch(report);
  let version = saved?.version;
  let current: SavedDialogStack = {};

  // Earlier panes saved the chat digest separately from the JSON draft.
  if (typeof saved?.value === "string") {
    values.set(DIALOG_STORAGE_KEY, saved.value);
    const legacy = readDialogStack(storage);
    if (legacy.dialogChat) current = legacy;
  } else if (
    isRecord(saved?.value) &&
    typeof saved.value.dialogChat === "string"
  ) {
    const dialogs = parsePersistedDialogs(saved.value.dialogs);

    if (dialogs.length) {
      current = { dialogs, dialogChat: saved.value.dialogChat };
    }
  }

  const store: DialogStore = {
    read: () => current,
    prepare(stack, change) {
      // A fresh edit can reclaim the slot. Closing only releases our own stack.
      const before = version;

      const claim =
        change !== "close" && host.readVersioned(DIALOG).catch(report);

      return () => {
        current = stack;

        enqueue(async () => {
          // A successful write from this pane can have advanced its version.
          if (claim && (version === before || version === undefined)) {
            version = (await claim)?.version ?? version;
          }

          if (version === undefined) return;
          const result = await host.writeVersioned(DIALOG, stack, version);
          version = result.isSet ? result.version : undefined;
        });
      };
    },
  };

  const viewState = hostUiState(
    { localStorage: storage, sessionStorage: storage },
    store,
  );

  return {
    storage,
    viewState,
    /** Queue the last edits before waiting for the host to finish writing. */
    flush: () => {
      viewState.flush?.();

      return pending;
    },
  };
}
