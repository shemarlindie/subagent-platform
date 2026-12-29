// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, fireEvent, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, onTestFinished, test, vi } from "vitest";

import { task } from "../../../app/state/controller-test-harness.ts";
import type { Snapshot, Task } from "../../../app/state/types.ts";
import {
  getElement,
  stubProperty,
} from "../../../shared/utils/dom-test-harness.ts";
import { renderTaskList } from "./task-list-test-harness.ts";

const named = (id: string, repository: string, patch: Partial<Task> = {}) => ({
  ...task(id, repository),
  title: id,
  ...patch,
});

// Seven tasks in /repo/a and one in /repo/b.
const tasks = [
  ...Array.from({ length: 7 }, (_, index) => named(`a${index}`, "/repo/a")),
  named("b0", "/repo/b"),
];

beforeEach(() => localStorage.clear());

function setup(patch: Partial<Snapshot> = {}) {
  const { controller, view, update } = renderTaskList({
    tasks,
    filter: "all",
    ...patch,
  });

  const group = (name: string) =>
    view.getByRole("group", { name: new RegExp(`^${name}`) });

  const rows = (name: string) =>
    within(group(name))
      .queryAllByRole("button")
      .map((button) => button.getAttribute("data-task"))
      .filter(Boolean);

  const toggle = (name: string) =>
    getElement<HTMLElement>(group(name), ".task-group-toggle");

  return { view, rows, toggle, update, controller, group };
}

test("choosing a task from outside the list opens its collapsed group", async () => {
  stubProperty(Element.prototype, "scrollIntoView", vi.fn());
  const { toggle, rows, update } = setup();

  await userEvent.click(toggle("b"));
  assert.deepEqual(rows("b"), []);

  const pinned = named("b1", "/repo/b", { pin_position: 0 });
  update({ tasks: [...tasks, pinned], selected: "b1" });
  update({ tasks: [...tasks, named("b1", "/repo/b")] });
  assert.deepEqual(rows("b"), []);

  update({ tasks, selected: "b0" });
  assert.deepEqual(rows("b"), ["b0"]);

  await userEvent.click(toggle("b"));
  update({ selected: "b1" });
  update({ tasks: [...tasks, named("b1", "/repo/b")] });
  assert.deepEqual(rows("b"), ["b0", "b1"]);
});

test("a collapsed header flags hidden unread tasks and tasks waiting on input", async () => {
  const { toggle, view } = setup({
    tasks: [
      ...tasks,
      named("b1", "/repo/b", {
        unread: true,
        pending_input: {
          kind: "question",
          id: "i",
          tool: "AskUserQuestion",
          input: {},
        },
      }),
    ],
  });

  const header = toggle("b");

  assert.equal(within(header).queryByText(/including/), null);
  await userEvent.click(header);
  view.getByText("2", { selector: ".task-group-count" });

  // b0 is still running. Screen readers hear one phrase in place of the dots.
  within(header).getByText(", including unread, needing input and working");
  assert.deepEqual(within(header).queryAllByRole("img"), []);
});

test("a collapsed header flags hidden tasks waiting for a rate limit", async () => {
  const { toggle } = setup({
    tasks: [
      ...tasks,
      named("b1", "/repo/b", {
        live_activity: { text: "Waiting for rate limit reset", state: "info" },
      }),
    ],
  });

  const header = toggle("b");
  await userEvent.click(header);

  within(header).getByText(", including waiting for a rate limit and working");
});

test("project groups page in steps of 25, collapse and keep older tasks reachable after archiving", async () => {
  const { rows, view, controller, group, update } = setup({
    tasks: [
      ...Array.from({ length: 40 }, (_, index) =>
        named(`a${index}`, "/repo/a"),
      ),
      named("b0", "/repo/b"),
    ],
    readCompleted: { "/repo/a": 30 },
  });

  // While a new search loads, the old rows have no cursor to continue from.
  assert.ok(group("a").querySelector('[aria-busy="true"]'));

  update({
    readCompletedPages: {
      search: "",
      through: { "/repo/a": { created_at: "2026-01-01", key: 1 } },
    },
  });

  const showMore = vi
    .spyOn(controller.readCompletedPaging, "showMore")
    .mockImplementation(() => {});

  const press = (name: RegExp) =>
    userEvent.click(view.getByRole("button", { name }));

  assert.deepEqual(rows("a"), ["a0", "a1", "a2", "a3", "a4"]);
  assert.match(group("a").textContent ?? "", /70 tasks/);

  // Loaded rows come first, and fill the step without a page.
  await press(/^Show 25 more · 65 left/);
  assert.equal(rows("a").length, 30);
  assert.equal(showMore.mock.calls.length, 0);

  // The last 10 loaded rows can't fill a step, so a page loads too.
  await press(/^Show 25 more · 40 left/);
  assert.equal(rows("a").length, 40);
  assert.deepEqual(showMore.mock.calls, [["/repo/a"]]);

  view.getByRole("button", { name: "Show 25 more · 30 left" });

  // Show less keeps loaded rows, and Show more then steps through them again.
  await press(/^Show less/);
  assert.equal(rows("a").length, 5);
  await press(/^Show 25 more · 65 left/);
  assert.equal(rows("a").length, 30);
  assert.equal(showMore.mock.calls.length, 1);

  // Archiving all loaded rows leaves a cursor and older tasks to reach.
  update({ tasks: [named("b0", "/repo/b")] });
  within(group("a")).getByRole("button", { name: "Show 25 more · 30 left" });
  update({ chatProject: "/repo/a", conversation: "chat" });
  showMore.mockClear();
  await press(/^Show 25 more/);
  assert.deepEqual(showMore.mock.calls, [["/repo/a"]]);
});

test("long groups show every row while searching or when one project is listed", () => {
  assert.equal(setup({ search: "a" }).rows("a").length, 7);
  cleanup();
  assert.equal(setup({ tasks: tasks.slice(0, 7) }).rows("a").length, 7);
});

test("selecting a local match shows the selection while older tasks are searched", () => {
  const { view } = setup({ search: "a3", readCompleted: { "/repo/a": 1 } });
  assert.equal(view.getByRole("status").textContent, "Searching…");

  fireEvent.click(view.getByRole("button", { name: /^a3/ }), { ctrlKey: true });
  assert.equal(view.getByRole("status").textContent, "1 selected");
});

test("bulk selection skips hidden rows and keeps picks hidden by Show less", async () => {
  const { view, toggle } = setup({ tasks: [...tasks, named("c0", "/repo/c")] });

  // a3 stays selected, so its menu acts on the selection as it is.
  const choose = async (name: string) => {
    fireEvent.contextMenu(view.getByRole("button", { name: /^a3/ }));

    await userEvent.click(await view.findByRole("menuitem", { name }));
  };

  const pressed = () =>
    view
      .queryAllByRole("button", { pressed: true })
      .map((row) => row.getAttribute("data-task"));

  fireEvent.click(toggle("b"));

  fireEvent.click(view.getByRole("button", { name: /^a3/ }), { ctrlKey: true });

  fireEvent.click(view.getByRole("button", { name: /^c0/ }), {
    shiftKey: true,
  });

  assert.deepEqual(pressed(), ["a3", "a4", "c0"]);

  await choose("Select all shown");
  assert.deepEqual(pressed(), ["a0", "a1", "a2", "a3", "a4", "c0"]);

  await userEvent.click(
    view.getByRole("button", { name: "Show 2 more, including working" }),
  );

  await choose("Select all shown");
  await userEvent.click(view.getByRole("button", { name: "Show less" }));
  await choose("Deselect shown");
  view.getByText("2 selected · 2 hidden");
  assert.deepEqual(pressed(), []);

  await userEvent.click(
    view.getByRole("button", { name: "Show 2 more, including working" }),
  );

  assert.deepEqual(pressed(), ["a5", "a6"]);

  // With every group collapsed, a header still opens the selection's menu.
  for (const name of ["a", "c"]) fireEvent.click(toggle(name));
  fireEvent.contextMenu(toggle("a"));
  await view.findByRole("menuitem", { name: /^Archive/ });
});

test("only a list of more than 500 rows leaves rows unmounted", () => {
  const many = (count: number) =>
    Array.from({ length: count }, (_, index) => named(`t${index}`, "/repo/a"));

  const mounted = () => view.container.querySelectorAll("[data-task]").length;

  // jsdom lays nothing out, so the list gets a view to fill.
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300);

  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );

  onTestFinished(() => {
    vi.unstubAllGlobals();
  });

  const { view, update } = setup({ tasks: many(500), repository: "/repo/a" });
  assert.equal(mounted(), 500);

  update({ tasks: many(501) });
  assert.ok(mounted() < 501);
});
