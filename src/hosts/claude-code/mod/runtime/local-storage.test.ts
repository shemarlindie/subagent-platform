import { expect, test } from "vitest";

import { paneStorage } from "./local-storage.ts";

function sharedStore() {
  const store = new Map<string, unknown>();
  let version = 0;

  return {
    storedKeys: () => Promise.resolve([...store.keys()]),
    load: (key: string) => Promise.resolve(store.get(key)),
    save: async (key: string, value: unknown) => void store.set(key, value),
    forget: async (key: string) => void store.delete(key),
    log: () => {},
    readVersioned: async (key: string) => ({ value: store.get(key), version }),
    async writeVersioned(key: string, value: unknown, expected: number) {
      if (expected !== version) return { isSet: false, version };
      store.set(key, value);

      return { isSet: true, version: ++version };
    },
  };
}

test("sessions open at once keep each other's saved items", async () => {
  const host = sharedStore();
  const first = await paneStorage(host);
  first.storage.setItem("sent", "Draft");
  await first.flush();
  const second = await paneStorage(host);

  first.storage.setItem("a", "From the first");
  first.storage.removeItem("sent");
  await first.flush();
  second.storage.setItem("b", "From the second");
  await second.flush();

  const { storage } = await paneStorage(host);
  expect(storage.getItem("a")).toBe("From the first");
  expect(storage.getItem("b")).toBe("From the second");
  expect(storage.getItem("sent")).toBeNull();
});

test("a delayed edit and close cannot replace another chat's Settings draft", async () => {
  const host = sharedStore();
  const first = await paneStorage(host);
  const second = await paneStorage(host);
  const dialog = { kind: "settings" } as const;
  const open = { view: {}, dialogs: [dialog] };
  first.viewState.save({ ...open, dialogChat: "a" });
  await first.flush();

  first.viewState.save({
    view: {},
    dialogChat: "a",
    dialogs: [{ ...dialog, draft: { prefix: "old/" } }],
  });

  second.viewState.save({ ...open, dialogChat: "b" });
  await second.flush();
  await first.flush();
  first.viewState.save({ view: {} });
  await first.flush();

  expect((await paneStorage(host)).viewState.initial).toEqual({
    ...open,
    dialogChat: "b",
  });

  const edited = { ...dialog, draft: { prefix: "branch/" } };
  second.viewState.save({ view: {}, dialogChat: "b", dialogs: [edited] });
  await second.flush();
  expect((await paneStorage(host)).viewState.initial.dialogs).toEqual([edited]);
});
