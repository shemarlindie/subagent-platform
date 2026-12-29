// @vitest-environment jsdom
// The recorder must load before React DOM. Import sorting keeps a side-effect
// import in place.
import "./render-recorder.ts";

import { expect, test, type TestContext } from "vitest";

import { mountBase } from "./base-state.ts";
import { recordRenders, type Render } from "./render-recorder.ts";
import { scenario } from "./render-scenarios/index.ts";
import { runScenario } from "./render-scenarios/scenario.ts";

// Each guard protects one render isolation result. Guards name components as
// React does, by their function: `GroupCard` is `ActivityGroupCard`'s inner
// component. A check that a component didn't render pairs with one that the
// changed component did, so a rename fails instead of passing.

type Filter = { mount?: boolean; within?: string };

/** Renders of `name`, updates unless `mount`, optionally inside `within`. */
function renders(
  all: Render[],
  name: string,
  { mount = false, within }: Filter = {},
) {
  return all.filter(
    (render) =>
      render.name === name &&
      render.mount === mount &&
      (!within || render.path.includes(within)),
  );
}

const run = (t: TestContext, label: string) => runScenario(t, scenario(label));

test("the guarded components mount in the base state", async (t) => {
  const recording = recordRenders();
  await mountBase(t);
  const mounted = new Set(recording.stop().renders.map(({ name }) => name));

  for (const name of [
    "AppShell",
    "PageOutlet",
    "EvidenceTabs",
    "ActivityPanel",
    "ChatPanel",
    "MessageQueue",
    "TaskList",
    "TaskRow",
    "TaskFilters",
    "ChatTimeline",
    "ChatMessageView",
    "TurnOutcomeRow",
    "ChatNoteRow",
    "MarkdownView",
    "MarkdownPart",
    "GroupCard",
  ]) {
    expect(mounted, name).toContain(name);
  }
});

test("an idle refresh with unchanged data commits and notifies nothing", async (t) => {
  // A conversation's panel also reads pending updates.
  for (const label of [
    "Idle refresh with unchanged data",
    "Idle refresh with unchanged data (scoped)",
  ]) {
    const result = await run(t, label);

    expect(result.commits, label).toBe(0);
    expect(result.renders, label).toEqual([]);
    expect(result.notifications, label).toBe(0);
  }
});

test("a streamed delta inside a paragraph commits nothing", async (t) => {
  const result = await run(t, "A streamed delta inside a paragraph");

  expect(result.commits).toBe(0);
});

test("a streamed delta that finishes a paragraph renders only the streaming message", async (t) => {
  const result = await run(t, "A streamed delta that finishes a paragraph");
  const updated = result.renders.filter(({ mount }) => !mount);

  expect(updated.map(({ name }) => name).sort()).toEqual([
    "ChatMessageView",
    "ChatTimeline",
    "LoadingSwap",
    "MarkdownView",
  ]);

  expect(renders(result.renders, "MarkdownPart", { mount: true })).toHaveLength(
    1,
  );
});

test("one task's status change renders only its row", async (t) => {
  const result = await run(t, "Another task's status changes");

  expect(renders(result.renders, "TaskRow")).toHaveLength(1);
});

test("storing a Chat message leaves the panel and other timeline rows alone", async (t) => {
  const result = await run(t, "A Chat message is stored");
  const within = "ChatTimeline";

  expect(
    renders(result.renders, "ChatMessageView", { mount: true, within }),
  ).toHaveLength(1);

  for (const name of ["ChatMessageView", "TurnOutcomeRow", "ChatNoteRow"]) {
    expect(renders(result.renders, name, { within }), name).toEqual([]);
  }

  expect(renders(result.renders, "ActivityPanel")).not.toEqual([]);
  expect(renders(result.renders, "EvidenceTabs")).toEqual([]);
  expect(renders(result.renders, "ChatPanel")).toEqual([]);
});

test("appending Activity with Chat shown leaves the Chat panel alone", async (t) => {
  const result = await run(t, "Activity events append with Chat shown");

  expect(renders(result.renders, "ActivityPanel")).not.toEqual([]);
  expect(renders(result.renders, "EvidenceTabs")).toEqual([]);
  expect(renders(result.renders, "ChatPanel")).toEqual([]);
});

test("unread and host changes leave the shell's pages alone", async (t) => {
  // The unread count sets the page title without rendering the shell.
  const unread = await run(t, "A task becomes unread");

  expect(renders(unread.renders, "TaskRow")).toHaveLength(1);
  expect(renders(unread.renders, "AppShell")).toEqual([]);

  const host = await run(t, "The host's state changes");

  expect(renders(host.renders, "AppShell")).toHaveLength(1);

  for (const name of [
    "PageOutlet",
    "EvidenceTabs",
    "ActivityPanel",
    "GroupCard",
  ]) {
    expect(renders(host.renders, name), name).toEqual([]);
  }
});

test("a connection warning updates the header without rendering the task list", async (t) => {
  const { renders: changes } = await run(t, "The service disconnects");
  expect(renders(changes, "HeaderStatus")).not.toEqual([]);
  expect(renders(changes, "TaskList")).toEqual([]);
});

test("the selected task's runtime updates one Activity card and no Chat message or queue", async (t) => {
  const result = await run(t, "The selected task's runtime changes");

  expect(renders(result.renders, "GroupCard")).toHaveLength(1);
  expect(renders(result.renders, "ChatTimeline")).not.toEqual([]);

  expect(
    renders(result.renders, "ChatMessageView", { within: "ChatTimeline" }),
  ).toEqual([]);

  expect(renders(result.renders, "MessageQueue")).toEqual([]);
});

test("a keystroke in a composer draft leaves the composer alone", async (t) => {
  const task = await run(t, "A keystroke in the task composer");
  const menu = renders(task.renders, "CommandMenu");

  expect(menu).not.toEqual([]);
  expect(menu.filter(({ wasted }) => wasted)).toEqual([]);
  expect(renders(task.renders, "Composer")).toEqual([]);

  const newTask = await run(t, "A keystroke in the new-task composer");

  expect(renders(newTask.renders, "NewTaskRow")).not.toEqual([]);
  expect(renders(newTask.renders, "NewTaskComposer")).toEqual([]);
});

test("a dialog's fields render only when their props change", async (t) => {
  const open = await run(t, "Open a dialog");

  // The form renders as its reads finish and its defaults fill in.
  expect(renders(open.renders, "DelegateForm")).not.toEqual([]);

  const passedDown = open.renders.filter(
    ({ name, wasted, cause }) =>
      [
        "ProjectField",
        "DescriptionField",
        "WorkspaceField",
        "RevisionField",
        "ProfileField",
        "ModelFields",
        "ApprovalField",
        "BudgetFields",
      ].includes(name) &&
      wasted &&
      cause !== "own state, context or store selection",
  );

  expect(passedDown).toEqual([]);

  // Closing keeps showing the form for its animation without rendering it.
  const close = await run(t, "Close a dialog");

  expect(renders(close.renders, "DialogHost")).not.toEqual([]);
  expect(renders(close.renders, "DelegateForm")).toEqual([]);
});

test("checking an archived task renders only its row", async (t) => {
  const result = await run(t, "Check an archived task");

  expect(renders(result.renders, "ArchivedTaskRow")).toHaveLength(1);
});

test("appending Activity events renders only the cards whose groups changed", async (t) => {
  const result = await run(t, "Activity events append with Activity shown");
  const cards = renders(result.renders, "GroupCard");

  expect(cards).not.toEqual([]);
  expect(cards.filter(({ wasted }) => wasted)).toEqual([]);
});

test("ending the selected task's thinking row updates one Activity card", async (t) => {
  const result = await run(t, "The selected task's status changes");

  expect(renders(result.renders, "GroupCard")).toHaveLength(1);
});

test("another task's runtime change keeps the filters from rendering", async (t) => {
  const result = await run(t, "Another task's runtime changes");

  expect(renders(result.renders, "TaskRow")).toHaveLength(1);
  expect(renders(result.renders, "TaskFilters")).toEqual([]);
});

test("storing a streamed reply renders only its new part and remounts nothing", async (t) => {
  const result = await run(t, "A streamed reply is stored");
  const within = "ChatTimeline";

  expect(
    renders(result.renders, "MarkdownPart", { mount: true, within }),
  ).toHaveLength(1);

  expect(renders(result.renders, "MarkdownPart", { within })).toEqual([]);
  expect(result.remounts).toEqual([]);
});
