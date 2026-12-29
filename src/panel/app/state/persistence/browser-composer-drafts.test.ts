import { afterEach, expect, test, vi } from "vitest";

import { memoryStorage } from "../../../shared/utils/dom-test-harness.ts";
import { browserComposerDrafts } from "./browser-composer-drafts.ts";

afterEach(() => vi.useRealTimers());

test("unavailable storage never interrupts draft reads, edits or clearing", () => {
  vi.useFakeTimers();
  const storage = memoryStorage();

  const unavailable = () => {
    throw new Error("Storage unavailable");
  };

  vi.spyOn(storage, "getItem").mockImplementation(unavailable);
  vi.spyOn(storage, "setItem").mockImplementation(unavailable);
  vi.spyOn(storage, "removeItem").mockImplementation(unavailable);
  const drafts = browserComposerDrafts(storage);

  expect(drafts.read("task", "one")).toBe("");
  expect(() => drafts.write("task", "one", "Unsent message")).not.toThrow();
  expect(drafts.read("task", "one")).toBe("Unsent message");
  expect(() => drafts.flush()).not.toThrow();
  drafts.write("task", "one", "Another edit");
  expect(() => drafts.write("task", "one", "")).not.toThrow();
  expect(() => vi.runAllTimers()).not.toThrow();
});

test("the latest pending edit wins, including clearing an already saved draft", () => {
  vi.useFakeTimers();
  const storage = memoryStorage();
  const drafts = browserComposerDrafts(storage);
  drafts.write("task", "one", "First edit");
  drafts.write("task", "one", "Latest edit");
  expect(drafts.read("task", "one")).toBe("Latest edit");
  vi.runAllTimers();

  expect(browserComposerDrafts(storage).read("task", "one")).toBe(
    "Latest edit",
  );

  drafts.write("task", "one", "Pending edit");
  drafts.write("task", "one", "");
  expect(drafts.read("task", "one")).toBe("");
  drafts.flush();
  expect(browserComposerDrafts(storage).read("task", "one")).toBe("");
  expect(storage.length).toBe(0);
  vi.runAllTimers();
  expect(storage.length).toBe(0);
});

test("task identifiers and the new-task scope keep independent drafts", () => {
  vi.useFakeTimers();
  const storage = memoryStorage();
  const drafts = browserComposerDrafts(storage);
  drafts.write("task", "one", "First task reply");
  drafts.write("task", "two", "Second task reply");
  drafts.write("newTask", "one", "New task request");
  drafts.flush();
  drafts.write("task", "one", "");
  drafts.flush();

  const restored = browserComposerDrafts(storage);
  expect(restored.read("task", "one")).toBe("");
  expect(restored.read("task", "two")).toBe("Second task reply");
  expect(restored.read("newTask", "one")).toBe("New task request");
});

test("another panel cannot restore deleted replies on a timer or when closing", () => {
  vi.useFakeTimers();
  const storage = memoryStorage();
  const deleting = browserComposerDrafts(storage);
  deleting.write("task", "saved", "Earlier reply");
  deleting.flush();

  const editing = browserComposerDrafts(storage);
  editing.write("task", "saved", "Delayed edit");
  editing.write("task", "kept", "Keep this");
  editing.write("task", "second", "Another reply");
  deleting.deleteTasks(["saved", "second"]);
  vi.runAllTimers();

  editing.write("task", "pending", "First edit");
  editing.write("newTask", "pending", "New task");
  deleting.deleteTasks(["pending"]);
  editing.flush();

  const reopened = browserComposerDrafts(storage);
  expect(reopened.read("task", "saved")).toBe("");
  expect(reopened.read("task", "second")).toBe("");
  expect(reopened.read("task", "pending")).toBe("");
  expect(reopened.read("task", "kept")).toBe("Keep this");
  expect(reopened.read("newTask", "pending")).toBe("New task");
});
