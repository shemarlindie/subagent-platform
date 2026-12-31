import assert from "node:assert/strict";

import { act, fireEvent, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import type { QueuedMessage } from "../../../../core/shared/tasks/model.ts";
import { getElement } from "../../../shared/utils/dom-test-harness.ts";
import { sent, setup } from "./chat-panel-test-harness.ts";

test("saving a queued message replaces the text it opened with and keeps later typing", async () => {
  const message = { id: "a", from: "user", delivery: "queue" } as const;

  const { tool, view, updateTask } = setup({
    queue: [{ ...message, message: "First" }],
  });

  const save = Promise.withResolvers<unknown>();
  tool.mockReturnValueOnce(save.promise);
  fireEvent.click(view.getByRole("button", { name: "Edit" }));
  const input = view.getByRole("textbox", { name: "Queued message" });
  // The panel receives the agent's edit while the editor is open.
  updateTask({ queue: [{ ...message, message: "Agent edit" }] });
  fireEvent.change(input, { target: { value: "Second" } });
  fireEvent.keyDown(input, { key: "Escape", isComposing: true });
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() => expect(tool).toHaveBeenCalledOnce());
  expect(tool.mock.calls[0]?.[1]).toMatchObject({ previous: "First" });

  fireEvent.change(input, { target: { value: "Third" } });
  await act(async () => save.resolve({}));

  expect(view.getByRole("textbox", { name: "Queued message" })).toHaveProperty(
    "value",
    "Third",
  );
});

test("queued messages reorder by dragging or Alt+arrows, behind a left-over steer", async () => {
  const queued = (id: string, message: string) => ({
    id,
    message,
    from: "user" as const,
    delivery: "queue" as const,
  });

  const queue: QueuedMessage[] = [
    { ...queued("msg_l", "Left over"), delivery: "steer", recorded: true },
    queued("msg_a", "A"),
    queued("msg_b", "B"),
    queued("msg_c", "C"),
  ];

  const { tool, view } = setup({ status: "running", queue });
  tool.mockResolvedValue({ queue, previous_index: 1 });

  const row = (id: string) =>
    getElement<HTMLElement>(view.container, `[data-message="${id}"]`);

  // The left-over steer stays fixed while queued messages can move.
  assert.equal(row("msg_l").getAttribute("draggable"), "false");
  assert.equal(row("msg_a").getAttribute("draggable"), "true");
  expect(row("msg_l").querySelector('[aria-label="Steer"]')).toBeNull();
  expect(row("msg_l").querySelector('[aria-label="Edit"]')).toBeNull();

  const moved = async (count: number) =>
    waitFor(() => assert.equal(tool.mock.calls.length, count));

  // At the top of the movable rows, Alt+Up does nothing.
  fireEvent.keyDown(row("msg_a"), { key: "ArrowUp", altKey: true });
  fireEvent.keyDown(row("msg_a"), { key: "ArrowDown" });
  fireEvent.keyDown(row("msg_a"), { key: "ArrowDown", altKey: true });
  await moved(1);

  // Dropping C over the lower half of the steer lands it first after it.
  const dataTransfer = { setData: vi.fn(), effectAllowed: "" };
  fireEvent.dragStart(row("msg_c"), { dataTransfer });
  assert.ok(row("msg_c").hasAttribute("data-dragging"));
  fireEvent.dragOver(row("msg_l"), { clientY: 100 });
  assert.equal(row("msg_a").dataset.drop, "before");
  fireEvent.drop(row("msg_a"));
  await moved(2);

  // Dropping a row where it already is sends nothing.
  fireEvent.dragStart(row("msg_b"), { dataTransfer });
  fireEvent.dragOver(row("msg_b"), { clientY: 0 });
  fireEvent.drop(row("msg_b"));
  fireEvent.dragEnd(row("msg_b"));
  expect(view.container.querySelector("[data-drop]")).toBeNull();
  expect(view.queryByRole("alert")).toBeNull();

  expect(sent(tool)).toEqual([
    [
      "move_queued_message",
      { task_id: "task-1", message_id: "msg_a", index: 2 },
    ],
    [
      "move_queued_message",
      { task_id: "task-1", message_id: "msg_c", index: 1 },
    ],
  ]);
});
