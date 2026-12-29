import { afterEach, expect, test, vi } from "vitest";

import { memoryStorage } from "../../../shared/utils/dom-test-harness.ts";
import { SessionStateStore } from "../session/session-state.ts";
import { browserComposerDrafts } from "./browser-composer-drafts.ts";

afterEach(() => vi.useRealTimers());

test("unavailable storage never interrupts draft reads, edits or clearing", () => {
  const storage = memoryStorage();

  const unavailable = () => {
    throw new Error("Storage unavailable");
  };

  vi.spyOn(storage, "getItem").mockImplementation(unavailable);
  vi.spyOn(storage, "setItem").mockImplementation(unavailable);
  vi.spyOn(storage, "removeItem").mockImplementation(unavailable);
  const drafts = browserComposerDrafts(storage);
  const session = new SessionStateStore(drafts);

  expect(session.get("task", "one").composerDraft).toBe("");
  session.update("task", "one", { composerDraft: "Unsent message" });
  expect(session.get("task", "one").composerDraft).toBe("Unsent message");
  session.remove("task", "one");
  expect(session.get("task", "one").composerDraft).toBe("");

  drafts.write("newTask", "one", "Unsent request");
  expect(() => drafts.flush()).not.toThrow();
});

test("the latest pending edit wins, including clearing an already saved draft", () => {
  vi.useFakeTimers();
  const storage = memoryStorage();
  const drafts = browserComposerDrafts(storage);
  drafts.write("newTask", "one", "First edit");
  drafts.write("newTask", "one", "Latest edit");
  expect(drafts.read("newTask", "one")).toBe("Latest edit");
  vi.runAllTimers();

  expect(browserComposerDrafts(storage).read("newTask", "one")).toBe(
    "Latest edit",
  );

  drafts.write("newTask", "one", "Pending edit");
  drafts.write("newTask", "one", "");
  expect(drafts.read("newTask", "one")).toBe("");
  drafts.flush();
  expect(browserComposerDrafts(storage).read("newTask", "one")).toBe("");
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
  const deleting = new SessionStateStore(browserComposerDrafts(storage));

  const editing = browserComposerDrafts(storage);
  editing.write("task", "saved", "Delayed edit");
  editing.write("task", "kept", "Keep this");
  deleting.remove("task", "saved");
  vi.runAllTimers();

  editing.write("task", "pending", "First edit");
  editing.write("newTask", "pending", "New task");
  deleting.remove("task", "pending");
  editing.flush();

  const reopened = browserComposerDrafts(storage);
  expect(reopened.read("task", "saved")).toBe("");
  expect(reopened.read("task", "pending")).toBe("");
  expect(reopened.read("task", "kept")).toBe("Keep this");
  expect(reopened.read("newTask", "pending")).toBe("New task");
});
