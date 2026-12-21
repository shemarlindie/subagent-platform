// @vitest-environment jsdom
import assert from "node:assert/strict";

import { act, fireEvent, waitFor } from "@testing-library/react";
import { expect, onTestFinished, test, vi } from "vitest";

import type { ChatItem } from "../../../../core/shared/tasks/conversation/chat.ts";
import type { Task } from "../../../app/state/types.ts";
import {
  noteItems,
  replyItems,
  scrollIntoHistory,
  setup,
} from "./chat-panel-test-harness.ts";

test("marking unread from another reply moves the New divider without leaving a copy behind", async () => {
  const { view } = setup({}, [], [...replyItems(1), ...replyItems(2)]);

  const [first, last] = view.getAllByRole("button", {
    name: "Mark unread from here",
  });

  assert.ok(first && last);
  fireEvent.click(first);
  await waitFor(() => view.getByRole("separator", { name: "New messages" }));
  fireEvent.click(last);

  // Without Web Animations, the divider it left is removed at once.
  await waitFor(() => {
    const dividers = view.container.querySelectorAll(".new-messages-divider");
    assert.equal(dividers.length, 1);

    assert.equal(
      dividers[0]?.nextElementSibling?.getAttribute("data-chat-item"),
      "response-2",
    );
  });
});

test("marking unread from a reply scrolls its New divider into view only when it is out of view", async () => {
  // Just below the 200 px viewport; the history scrolls at most 400 px.
  let dividerTop = 200;

  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      if (this.classList.contains("chat-timeline")) {
        return new DOMRect(0, 0, 300, 200);
      }

      if (this.getAttribute("data-chat-item") === "new-messages") {
        return new DOMRect(0, dividerTop, 300, 20);
      }

      return new DOMRect(0, 0, 300, 0);
    },
  );

  const { view } = setup({}, [], replyItems(1));
  scrollIntoHistory(view);

  const history = view.getByRole("region", { name: "Chat history" });
  const before = history.scrollTop;

  fireEvent.click(view.getByRole("button", { name: "Mark unread from here" }));

  await waitFor(() => assert.equal(history.scrollTop - before, 200));

  dividerTop = 60;
  scrollIntoHistory(view);
  const shown = history.scrollTop;

  // A second mark whose divider is already in view leaves the reader where they are.
  fireEvent.click(view.getByRole("button", { name: "Mark unread from here" }));

  await act(async () => {});
  assert.equal(history.scrollTop, shown);
});

const markReadCalls = (tool: ReturnType<typeof setup>["tool"]) =>
  tool.mock.calls.filter(([name]) => name === "app_set_task_read");

test("list fetches keep the task read only while Chat is at its latest message", async () => {
  const { controller, task, view } = setup({}, [], noteItems);
  const listed: Task[] = [{ ...task, unread: true, read_through: 2 }];

  await waitFor(() =>
    assert.equal(
      controller.taskActions.unread.settle(listed)[0]?.unread,
      undefined,
    ),
  );

  scrollIntoHistory(view);
  assert.equal(controller.taskActions.unread.settle(listed), listed);
});

test("a hidden panel marks nothing read until it is shown", async () => {
  Object.defineProperty(document, "hidden", {
    configurable: true,
    value: true,
  });

  onTestFinished(() => {
    Reflect.deleteProperty(document, "hidden");
  });

  const { tool } = setup({ unread: true }, [], noteItems);
  await act(async () => {});
  assert.deepEqual(markReadCalls(tool), []);

  Reflect.deleteProperty(document, "hidden");

  act(() => {
    document.dispatchEvent(new window.Event("visibilitychange"));
  });

  await waitFor(() => assert.equal(markReadCalls(tool).length, 1));
});

const failureNotes = noteItems.map((_, index): ChatItem => ({
  kind: "note",
  id: `note-${index}`,
  event_id: index,
  timestamp: "",
  note: "failure",
  text: `Failure ${index}`,
}));

test("marking the open task read removes its New divider", async () => {
  const { controller, task, view, reopen } = setup(
    { unread: true, read_through: 3 },
    [],
    failureNotes,
  );

  view.getByRole("separator", { name: "New messages" });

  (controller as unknown as { patch(patch: object): void }).patch({
    selected: task.id,
  });

  await act(() => controller.taskActions.unread.markRead(task));
  expect(view.queryByRole("separator", { name: "New messages" })).toBeNull();

  // The mark belongs to that opening; unread again later, the task divides anew.
  reopen({ unread: true, read_through: 3 });
  expect(view.getByRole("separator", { name: "New messages" })).toBeTruthy();
});

test("a task marked unread opens without a New divider until the service gives its marker", () => {
  const { view } = setup({ unread: true }, [], noteItems);

  expect(view.queryByRole("separator", { name: "New messages" })).toBeNull();
});

test("a task marked unread with nothing new opens without a divider, and a later reply adds none", () => {
  const { view, updateChat, updateTask } = setup(
    { unread: true, read_through: noteItems.length },
    [],
    noteItems,
  );

  expect(view.queryByRole("separator", { name: "New messages" })).toBeNull();

  const later: ChatItem = {
    kind: "note",
    id: "later",
    event_id: noteItems.length + 1,
    timestamp: "",
    note: "failure",
    text: "Later failure",
  };

  updateChat([...noteItems, later]);
  updateTask({ unread: true });
  expect(view.getByText("Later failure")).toBeTruthy();
  expect(view.queryByRole("separator", { name: "New messages" })).toBeNull();
});

test("Chat short of its latest message marks nothing read, and sending loads the latest", async () => {
  // jsdom has no IntersectionObserver, which the newer page's loader uses.
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );

  onTestFinished(() => {
    vi.unstubAllGlobals();
  });

  const { controller, tool, type, composer } = setup(
    { unread: true },
    [],
    noteItems,
    { newer: true },
  );

  const loadLatest = vi
    .spyOn(controller.taskDetails, "loadLatestChat")
    .mockResolvedValue();

  await act(async () => {});
  assert.deepEqual(markReadCalls(tool), []);

  type("Next step");
  fireEvent.keyDown(composer, { key: "Enter" });
  await waitFor(() => assert.equal(loadLatest.mock.calls.length, 1));
});
