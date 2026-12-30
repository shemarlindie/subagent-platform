import userEvent from "@testing-library/user-event";
import { assert, beforeEach, expect, it } from "vitest";

import type { ChatChild } from "../../../../core/shared/tasks/conversation/child-chat.ts";
import { steps } from "../../../../core/shared/tasks/plan-test-harness.ts";
import { stubProperty } from "../../../shared/utils/dom-test-harness.ts";
import { setup } from "./chat-panel-test-harness.ts";

beforeEach(() =>
  stubProperty(HTMLElement.prototype, "scrollIntoView", () => {}),
);

const child = (id: string, eventId: number, text: string): ChatChild => ({
  kind: "child",
  id,
  name: id,
  event_id: eventId,
  turn: 1,
  lifecycle: "started",
  latest_message_index: 0,
  rows: [{ kind: "message", id: eventId, text }],
});

const running = { turn: 1, status: "running" } as const;

it("keeps focus through a plan revision and respects closing agents before they move to history", async () => {
  const user = userEvent.setup();
  const first = child("Amber", 2, "Reading [docs](https://example.com)");
  const revised = { steps: steps("in_progress", "pending") };

  const { view, updateChat, updateTask } = setup(
    { ...running, plan: { steps: steps("in_progress") } },
    [],
    [first],
  );

  const plan = view.getByRole("button", { name: /Plan/ });
  const agent = view.getByRole("button", { name: /Amber/ });
  await user.click(agent);
  expect(plan.ariaExpanded).toBe("false");
  const link = view.getByRole("link");
  link.focus();
  updateTask({ plan: revised });
  expect(document.activeElement).toBe(link);
  expect(plan.ariaExpanded).toBe("false");

  updateChat([first, child("Blue", 3, "Checking")]);

  expect(document.activeElement).toBe(link);
  const blue = view.getByRole("button", { name: /Blue/ });
  await user.click(blue);
  expect(agent.ariaExpanded).toBe("false");
  expect(blue.ariaExpanded).toBe("true");
  expect(plan.ariaExpanded).toBe("false");
  await user.click(plan);
  expect(blue.ariaExpanded).toBe("false");
  expect(plan.ariaExpanded).toBe("true");

  updateChat([first]);
  await user.click(plan);
  expect(agent.ariaExpanded).toBe("false");
  updateTask({ status: "completed", plan: undefined });

  expect(view.getByRole("button", { name: /Amber/ }).ariaExpanded).toBe(
    "false",
  );
});

it("moves an open single child into history when its turn ends without a recorded outcome", async () => {
  const user = userEvent.setup();

  const agent = { ...child("Amber", 2, "Reading"), lifecycle: undefined };

  const { view, updateTask } = setup(running, [], [agent]);
  const footer = view.container.querySelector(".chat-progress-cards");
  assert.ok(footer);
  const trigger = view.getByRole("button", { name: /Activity observed/ });
  expect(footer.contains(trigger)).toBe(true);
  trigger.focus();
  await user.keyboard("{Enter}");

  updateTask({ status: "completed" });
  const ended = view.getByRole("button", { name: /Outcome not reported/ });
  expect(footer.childElementCount).toBe(0);
  expect(document.activeElement).toBe(ended);
  expect(ended.ariaExpanded).toBe("true");

  ended.blur();
  updateTask(running);
  expect(document.activeElement).toBe(document.body);
});

it("keeps the inspected history and focus as children finish and resume", async () => {
  const user = userEvent.setup();
  const first = child("Amber", 2, "Reading [amber](https://example.com).");
  const blue = child("Blue", 3, "Reading blue");
  const { view, updateChat, updateTask } = setup(running, [], [first, blue]);

  const amber = view.getByRole("button", {
    name: /Amber.*Reading/,
    description: "View history",
  });

  const other = view.getByRole("button", { name: /Blue.*Reading blue/ });
  amber.focus();
  await user.keyboard("{Enter}");
  await user.tab();
  const link = view.getByRole("link", { name: "amber" });
  expect(document.activeElement).toBe(link);

  const recovered: ChatChild = {
    ...first,
    event_id: 4,
    rows: [...first.rows, { id: 4, kind: "tool", text: "Checking amber" }],
  };

  updateChat([recovered, blue]);
  expect(document.activeElement).toBe(link);
  view.getByText("Checking amber");
  amber.focus();
  await user.keyboard(" ");
  expect(amber.textContent).toContain("Reading [amber]");
  await user.keyboard("{Enter}");

  const finished: ChatChild = {
    ...recovered,
    event_id: 5,
    lifecycle: "completed",
    latest_message_index: 2,
    rows: [...recovered.rows, { id: 5, kind: "result", text: "Amber result" }],
  };

  updateChat([finished, blue]);

  const result = view.getByRole("button", {
    name: /Amber.*Finished/,
    description: "Hide history",
  });

  expect(view.getAllByText("Amber result")).toHaveLength(1);
  expect(document.activeElement).toBe(result);
  expect(result.ariaExpanded).toBe("true");

  updateChat([recovered, blue]);

  expect(document.activeElement).toBe(
    view.getByRole("button", { name: /Amber.*Running/ }),
  );

  other.focus();
  updateChat([finished, { ...blue, lifecycle: "completed" }]);
  updateTask({ status: "completed" });

  expect(document.activeElement).toBe(
    view.getByRole("button", { name: /^Blue.*Finished/ }),
  );
});
