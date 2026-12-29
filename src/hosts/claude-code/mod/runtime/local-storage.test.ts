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
  const reload = async () => (await paneStorage(host)).viewState.initial;
  const dialog = { kind: "settings" } as const;
  const a = { view: {}, dialogs: [dialog], dialogChat: "a" };
  const b = { ...a, dialogChat: "b" };
  const edited = (prefix: string) => [{ ...dialog, draft: { prefix } }];
  first.viewState.save(a);
  await first.flush();
  first.viewState.save({ ...a, dialogs: edited("old/") });
  second.viewState.save(b);
  await second.flush();
  await first.flush();
  first.viewState.save({ view: {} });
  await first.flush();

  expect(await reload()).toEqual(b);

  async function editSecond(prefix: string) {
    const next = { ...b, dialogs: edited(prefix) };
    second.viewState.save(next);
    await second.flush();
    expect(await reload()).toEqual(next);
  }

  await editSecond("branch/");
  first.viewState.save(a);
  first.viewState.save({ view: {} });
  await first.flush();
  expect(await reload()).toEqual({ view: {} });
  await editSecond("latest/");
});
