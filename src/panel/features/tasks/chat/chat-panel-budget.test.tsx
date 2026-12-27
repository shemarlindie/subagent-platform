// @vitest-environment jsdom
import assert from "node:assert/strict";

import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, test } from "vitest";

import { base, sent, setup } from "./chat-panel-test-harness.ts";

const costLimit = {
  status: "failed",
  error_code: "cost_budget_exhausted",
  cost_usd: 5.02,
} as const;

/** The focused composer offers to continue without overwriting a draft. */
function expectContinuePrompt(composer: HTMLElement, text: string) {
  expect(composer).toHaveProperty("value", text);
  expect(document.activeElement).toBe(composer);

  expect(screen.getByRole("tooltip").textContent).toBe(
    "Press ENTER to continue",
  );
}

test("removing the cost limit preserves the composer draft", async () => {
  const { tool, view, composer, type, updateTask } = setup(costLimit);
  type("Keep this draft");

  const limit = screen.getByRole<HTMLInputElement>("spinbutton", {
    name: "Cost limit",
  });

  const apply = screen.getByRole<HTMLButtonElement>("button", {
    name: "Apply",
  });

  assert.equal(limit.value, "5");
  assert.equal(apply.disabled, true);

  fireEvent.change(limit, { target: { value: "4" } });
  assert.equal(apply.disabled, true);

  expect(view.getByRole("alert").textContent).toMatch(
    /Enter a limit higher than \$5/,
  );

  const toggle = view.getByRole("switch", { name: "Cost limit" });
  fireEvent.click(toggle);
  assert.equal(limit.disabled, true);
  expect(view.queryByRole("alert")).toBeNull();
  fireEvent.click(toggle);
  assert.equal(limit.value, "4");
  assert.equal(apply.disabled, true);

  fireEvent.click(toggle);
  fireEvent.click(apply);

  await waitFor(() =>
    expect(sent(tool)).toEqual([
      [
        "app_raise_budget",
        { task_id: "task-1", budget: { max_cost_usd: null } },
      ],
    ]),
  );

  updateTask({ budget: { max_cost_usd: null } });
  await waitFor(() => expectContinuePrompt(composer, "Keep this draft"));
});

test("budget controls lock while a limit update is in flight", async () => {
  const { tool, view, composer, updateTask } = setup(costLimit);

  const update = Promise.withResolvers<unknown>();
  tool.mockReturnValueOnce(update.promise);

  const limit = view.getByRole("spinbutton", { name: "Cost limit" });
  const limitSwitch = view.getByRole("switch", { name: "Cost limit" });

  fireEvent.change(limit, { target: { value: "8" } });
  fireEvent.click(view.getByRole("button", { name: "Apply" }));

  expect((limit as HTMLInputElement).disabled).toBe(true);
  expect(limitSwitch.hasAttribute("data-disabled")).toBe(true);
  assert.equal((composer as HTMLTextAreaElement).value, "");
  expect(view.queryByRole("tooltip")).toBeNull();

  update.resolve({});

  updateTask({
    budget: { ...base.budget, max_cost_usd: 8 },
    budget_raised_for_turn: { turn: 1, cost: true },
  });

  await waitFor(() => {
    expect(view.queryByRole("spinbutton", { name: "Cost limit" })).toBeNull();
    expect(view.queryByRole("switch", { name: "Cost limit" })).toBeNull();
    expectContinuePrompt(composer, "Continue");
  });
});

test("a failed limit update does not prompt to continue", async () => {
  const { tool, view, composer } = setup(costLimit);

  tool.mockRejectedValueOnce(new Error("Could not update the limit"));

  fireEvent.change(view.getByRole("spinbutton", { name: "Cost limit" }), {
    target: { value: "8" },
  });

  fireEvent.click(view.getByRole("button", { name: "Apply" }));

  await waitFor(() =>
    expect(view.getByRole("alert").textContent).toBe(
      "Could not update the limit",
    ),
  );

  assert.equal((composer as HTMLTextAreaElement).value, "");
  expect(view.queryByRole("tooltip")).toBeNull();
});

test("a successful limit update opens and focuses a collapsed composer", async () => {
  const { tool, view, updateTask } = setup(costLimit);

  fireEvent.click(view.getByRole("button", { name: "Hide composer" }));
  expect(view.queryByRole("textbox", { name: "Message" })).toBeNull();

  fireEvent.change(view.getByRole("spinbutton", { name: "Cost limit" }), {
    target: { value: "8" },
  });

  fireEvent.click(view.getByRole("button", { name: "Apply" }));

  await waitFor(() => assert.equal(sent(tool).length, 1));

  updateTask({
    budget: { ...base.budget, max_cost_usd: 8 },
    budget_raised_for_turn: { turn: 1, cost: true },
  });

  await waitFor(() => {
    const composer = view.getByRole("textbox", { name: "Message" });
    expectContinuePrompt(composer, "Continue");
  });
});
