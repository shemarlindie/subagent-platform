// @vitest-environment jsdom
import { expect, test } from "vitest";

import { task } from "../../../app/state/controller-test-harness.ts";
import { renderTaskList } from "./task-list-test-harness.ts";

test("Unread replaces Clear filter with Mark all read unless there is a search", () => {
  const { view, update } = renderTaskList({
    tasks: [
      { ...task("a"), unread: true },
      { ...task("b"), unread: true },
      task("c"),
    ],
    filter: "unread",
  });

  expect(view.queryByRole("button", { name: "Clear filter" })).toBeNull();
  expect(view.getByRole("button", { name: "Mark all read" })).toBeTruthy();
  update({ search: "review" });
  expect(view.getByRole("button", { name: "Mark all read" })).toBeTruthy();
  expect(view.getByRole("button", { name: "Clear filter" })).toBeTruthy();
});
