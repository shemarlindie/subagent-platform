// @vitest-environment jsdom
import assert from "node:assert/strict";

import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, test } from "vitest";

import { sent, setup } from "./chat-panel-test-harness.ts";

const costLimit = {
  status: "failed",
  error_code: "cost_budget_exhausted",
  cost_usd: 5.024,
} as const;

function costControls() {
  return {
    limit: screen.getByRole<HTMLInputElement>("spinbutton", {
      name: "Cost limit",
    }),
    toggle: screen.getByRole("switch", { name: "Cost limit" }),
    apply: screen.getByRole<HTMLButtonElement>("button", { name: "Apply" }),
  };
}

function expectContinuePrompt(composer: HTMLElement, text: string) {
  expect(composer).toHaveProperty("value", text);
  expect(document.activeElement).toBe(composer);

  expect(screen.getByRole("tooltip").textContent).toBe(
    "Press ENTER to continue",
  );
}

test("removing the cost limit preserves the composer draft", async () => {
  const { tool, composer, type, updateTask } = setup(costLimit);
  type("Keep this draft");

  const { limit, toggle, apply } = costControls();
  assert.equal(limit.value, "5");
  assert.equal(apply.disabled, true);

  fireEvent.change(limit, { target: { value: "5.021" } });
  assert.equal(apply.disabled, true);

  expect(screen.getByRole("alert").textContent).toMatch(
    /above the current limit and the amount spent/,
  );

  fireEvent.click(toggle);
  assert.equal(limit.disabled, true);
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.click(toggle);
  assert.equal(limit.value, "5.021");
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

test("a failed raise unlocks the controls and prompts to continue only after a successful retry", async () => {
  const { tool, composer, updateTask } = setup(costLimit);
  const update = Promise.withResolvers<unknown>();
  tool.mockReturnValueOnce(update.promise);

  const { limit, toggle, apply } = costControls();
  fireEvent.change(limit, { target: { value: "8" } });
  fireEvent.click(apply);
  assert.equal(limit.disabled, true);
  expect(toggle.hasAttribute("data-disabled")).toBe(true);
  expect(composer).toHaveProperty("value", "");
  expect(screen.queryByRole("tooltip")).toBeNull();

  update.reject(new Error("Could not update the limit"));

  expect((await screen.findByRole("alert")).textContent).toBe(
    "Could not update the limit",
  );

  assert.equal(limit.disabled, false);
  expect(composer).toHaveProperty("value", "");
  expect(screen.queryByRole("tooltip")).toBeNull();

  fireEvent.click(apply);
  await waitFor(() => assert.equal(sent(tool).length, 2));
  updateTask({ budget: { max_cost_usd: 8 }, budget_raised_for_turn: 1 });

  await waitFor(() => {
    expect(
      screen.queryByRole("group", { name: "Raise cost limit" }),
    ).toBeNull();

    expectContinuePrompt(composer, "Continue");
  });
});

test("a successful limit update opens and focuses a collapsed composer", async () => {
  const { tool, updateTask } = setup(costLimit);

  fireEvent.click(screen.getByRole("button", { name: "Hide composer" }));
  expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull();

  const { limit, apply } = costControls();
  fireEvent.change(limit, { target: { value: "8" } });
  fireEvent.click(apply);
  await waitFor(() => assert.equal(sent(tool).length, 1));

  updateTask({
    budget: { max_cost_usd: 8 },
    budget_raised_for_turn: 1,
  });

  await waitFor(() => {
    const composer = screen.getByRole("textbox", { name: "Message" });
    expectContinuePrompt(composer, "Continue");
  });
});
