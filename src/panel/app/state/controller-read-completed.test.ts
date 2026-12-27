import { expect, test, vi } from "vitest";

import { lightList } from "../../../../dev/panel/scenarios/task-list-tools.ts";
import { flush, setup, task } from "./controller-test-harness.ts";
import { taskFilters, visibleTaskList } from "./selectors.ts";
import type { Task } from "./types.ts";

const done = (n: number, title = "Review"): Task => ({
  ...task(`done_${n}`),
  status: "completed",
  title,
  created_at: new Date(n * 1000).toISOString(),
});

test("Done pages read completed tasks, keeps loaded pages across refreshes and searches the rest", async (t) => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  t.onTestFinished(() => void vi.useRealTimers());
  const { controller, transport } = setup(true);

  let tasks = [
    ...Array.from({ length: 50 }, (_, i) => done(50 - i)),
    done(0, "Fix the needle"),
  ];

  transport.handler = (name, args) =>
    name === "app_list_tasks" ? lightList(tasks, args) : undefined;

  const loaded = () => controller.getSnapshot().tasks.length;

  const doneCount = () =>
    taskFilters(controller.getSnapshot()).counts.completed;

  // With nothing unfinished, the default filter is Done, so a page loads.
  await controller.start();
  await flush();
  expect(loaded()).toBe(25);
  expect(doneCount()).toBe(51);

  controller.readCompletedPaging.showMore("/repo/a");
  expect(controller.getSnapshot().readCompletedPages.loading).toBe("/repo/a");
  await flush();
  expect(loaded()).toBe(50);
  expect(controller.getSnapshot().readCompletedPages.loading).toBeUndefined();

  // A refresh keeps both pages and adds a newer task at the top.
  tasks = [done(51), ...tasks];
  await controller.refresh();
  expect(loaded()).toBe(51);
  expect(doneCount()).toBe(52);

  // Other filters read none of them.
  controller.setFilter("active");
  await controller.refresh();

  expect(transport.taskListReads.at(-1)?.read_completed).toBe("none");

  // A search reads its matches past the loaded pages once typing pauses.
  controller.setSearch("needle");
  await vi.advanceTimersByTimeAsync(300);

  controller.setFilter("completed");
  const list = () => visibleTaskList(controller.getSnapshot());
  expect(doneCount()).toBe(1);

  // Reopening the same panel sends a preview without older matches.
  transport.events.scope({
    ...transport.context,
    ...lightList(tasks, { read_completed: "none" }),
  });

  expect(list().tasks.map((task) => task.id)).toEqual(["done_0"]);
  await flush();

  // Wait for the first page before declaring the search empty.
  const pending = { searching: true, empty: false, unloaded: 0 };
  controller.setSearch("missing");
  expect(list()).toMatchObject(pending);
  vi.advanceTimersByTime(300);
  expect(list()).toMatchObject(pending);
  await flush();
  expect(list()).toMatchObject({ searching: false, empty: true });
});
