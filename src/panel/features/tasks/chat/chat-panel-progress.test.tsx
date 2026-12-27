// @vitest-environment jsdom
import userEvent from "@testing-library/user-event";
import { assert, expect, it } from "vitest";

import type { ChatChild } from "../../../../core/shared/tasks/conversation/child-chat.ts";
import { steps } from "../../../../core/shared/tasks/plan-test-harness.ts";
import { setup } from "./chat-panel-test-harness.ts";

const child = (id: string, time: string, text: string): ChatChild => ({
  kind: "child",
  id,
  name: id,
  event_id: Number(time),
  turn: 1,
  lifecycle: "started",
  rows: [{ kind: "message", id: Number(time), timestamp: time, text }],
});

const running = { turn: 1, status: "running" } as const;

it("keeps focus through a plan revision and respects closing agents before they move to history", async () => {
  const user = userEvent.setup();
  const first = child("Amber", "02", "Reading [docs](https://example.com)");
  const revised = { steps: steps("in_progress", "pending") };

  const { view, updateChat, updateTask } = setup(
    { ...running, plan: { steps: steps("in_progress") } },
    [],
    [first],
  );

  const plan = view.getByRole("button", { name: /Plan/ });
  await user.click(view.getByRole("button", { name: /Amber/ }));
  expect(plan.ariaExpanded).toBe("false");
  const link = view.getByRole("link");
  link.focus();
  updateTask({ plan: revised });
  expect(document.activeElement).toBe(link);
  expect(plan.ariaExpanded).toBe("false");

  updateChat([first, child("Blue", "03", "Checking")]);

  const roster = view.getByRole("button", { name: /2 agents/ });
  expect(roster.ariaExpanded).toBe("true");
  await user.click(plan);
  expect(roster.ariaExpanded).toBe("false");

  updateChat([first]);
  const agent = view.getByRole("button", { name: /Amber/ });
  expect(agent.ariaExpanded).toBe("false");
  await user.click(plan);
  expect(agent.ariaExpanded).toBe("false");
  updateTask({ status: "completed", plan: undefined });

  expect(view.getByRole("button", { name: /Amber/ }).ariaExpanded).toBe(
    "false",
  );
});

it("moves an open single child into history when its turn ends without a recorded outcome", async () => {
  const user = userEvent.setup();

  const agent = { ...child("Amber", "02", "Reading"), lifecycle: undefined };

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

it("keeps an inspected child through grouping, later deliveries and turn completion", async () => {
  const user = userEvent.setup();
  const first = child("Amber", "02", "Reading [amber](https://example.com).");
  const blue = child("Blue", "03", "Reading blue");

  const { view, updateTask, updateChat } = setup(running, [], [first]);
  view.getByRole("button", { name: /Amber/ }).focus();
  await user.keyboard("{Enter}");
  await user.tab();

  expect(document.activeElement).toBe(
    view.getByRole("link", { name: "amber" }),
  );

  updateChat([first, blue]);
  const footer = view.container.querySelector(".chat-progress-cards");
  assert.ok(footer);
  const amber = view.getByRole("button", { name: "Amber Running" });
  expect(footer.contains(amber)).toBe(true);
  expect(document.activeElement).toBe(amber);
  const group = view.getByRole("button", { name: /2 agents/ });
  expect(group.textContent).toContain("Amber · Reading");

  // An older action recovered after Blue must not win the latest preview.
  const recovered: ChatChild = {
    ...first,
    event_id: 4,
    rows: [
      ...first.rows,
      { id: 4, timestamp: "02", kind: "tool", text: "Checking amber" },
    ],
  };

  updateChat([recovered, blue]);
  await user.keyboard(" ");
  expect(group.textContent).toContain("Blue · Reading blue");
  await user.keyboard("{Enter}");

  const finished: ChatChild = {
    ...recovered,
    lifecycle: "completed",
    rows: [
      ...recovered.rows,
      { id: 5, timestamp: "04", kind: "result", text: "Amber result" },
    ],
  };

  updateChat([finished, blue]);

  const result = view.getByRole("button", {
    name: /Amber.*Finished.*Amber result/,
  });

  expect(footer.contains(result)).toBe(false);
  expect(document.activeElement).toBe(result);
  expect(result.ariaExpanded).toBe("true");
  expect(footer.textContent).toContain("BlueRunning");
  updateChat([recovered, blue]);

  expect(document.activeElement).toBe(
    view.getByRole("button", { name: "Amber Running" }),
  );

  updateTask({ status: "completed" });

  const ended = view.getByRole("button", {
    name: /Amber.*Outcome not reported/,
  });

  expect(document.activeElement).toBe(ended);

  // When the whole roster finishes, its focused heading stays in this turn.
  const older = { ...finished, id: "older", name: "Older", turn: 0 };
  updateTask(running);
  updateChat([older, recovered, blue]);
  view.getByRole("button", { name: /2 agents/ }).focus();

  updateChat([older, finished, { ...blue, lifecycle: "completed" }]);
  updateTask({ status: "completed" });

  expect(document.activeElement).toBe(
    view.getByRole("button", { name: /^Amber.*Finished/ }),
  );
});
