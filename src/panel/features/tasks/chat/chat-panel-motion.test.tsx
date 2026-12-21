// @vitest-environment jsdom
import { expect, test, vi } from "vitest";

import type { ChatItem } from "../../../../core/shared/tasks/conversation/chat.ts";
import { captureAnimations } from "../../../shared/utils/dom-test-harness.ts";
import { setup } from "./chat-panel-test-harness.ts";

function message(id: string, eventId: number): ChatItem {
  return {
    kind: "message",
    id,
    event_id: eventId,
    message: {
      id,
      event_id: eventId,
      timestamp: "2026-10-26T12:00:00Z",
      turn: eventId,
      from: "parent",
      kind: "message",
      text: `Review request ${eventId}`,
    },
  };
}

function captureEntrances() {
  const { calls: animations } = captureAnimations();
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(120);

  return (id: string) =>
    animations.filter(
      ({ element, frames }) =>
        element.dataset.message === id && frames.some((frame) => frame.height),
    );
}

test("new messages ease into existing history without replaying loaded history", () => {
  const entrances = captureEntrances();
  const initial = message("initial", 1);
  const { view, updateChat, updateTask } = setup({}, [], [initial]);

  expect(entrances("initial")).toHaveLength(0);
  updateChat([initial, message("arrival", 2)]);
  expect(entrances("arrival")).toHaveLength(1);

  expect(entrances("arrival")[0]?.element).toBe(
    view.container.querySelector('[data-message="arrival"]'),
  );

  expect(entrances("arrival")[0]?.frames.map((frame) => frame.height)).toEqual([
    "0px",
    "120px",
  ]);

  updateTask({ runtime_ms: 61_000 });
  expect(entrances("arrival")).toHaveLength(1);
  expect(entrances("initial")).toHaveLength(0);
});
