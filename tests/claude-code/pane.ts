import { expect, test } from "claude-code/testing";

import { openPane } from "./fixture.ts";

test("the project filter groups worktrees and reveals input from another project", async ($, on) => {
  const { press, waitFor, ui, otherTasks } = await openPane($, on);
  await press("task-back");
  await waitFor("task-audit");
  expect(await ui.find({ key: "Project" })).toBeUndefined();

  const project = "/demo/project/client";

  otherTasks.push(
    { id: "client", repository: project },
    { id: "linked", repository: "/demo/worktree", project },
  );

  await waitFor("Project");
  await ui.select({ key: "Project", value: project });
  await waitFor("task-linked");
  expect(await ui.find({ key: "task-audit" })).toBeUndefined();
  expect(await ui.find({ key: "task-client" })).toBeDefined();

  otherTasks.push({
    id: "waiting",
    status: "waiting",
    pending_input: {
      id: "release",
      kind: "permission",
      tool: "Edit",
      input: {},
    },
  });

  await waitFor("hidden-project-input");
  expect(await ui.find({ key: "task-waiting" })).toBeUndefined();
  await press("hidden-project-input");
  await waitFor("permission:release-allow");
});

test("Needs you submits the listed starts with the chosen server access", async ($, on) => {
  const { press, waitFor, reviews, answers } = await openPane($, on);
  await press("task-back");

  reviews.push({
    id: "first",
    group: "website",
    provider: "claude",
    repository: "/demo/website",
    source: "/demo/website",
    kind: "allow",
    offer_servers: true,
    tasks: [
      { task_id: "a", request_id: "first", title: "Review the API" },
      { task_id: "b", request_id: "second", title: "Check the tests" },
    ],
  });

  await press("project-reviews");
  const toggle = "toggle-project-servers-first";
  await waitFor(toggle, ({ label }) => String(label).endsWith(", checked"));
  await press(toggle);
  await waitFor(toggle, ({ label }) => String(label).endsWith(", unchecked"));
  await press("start-first");

  expect(answers).toEqual([
    {
      type: "project_review",
      action: "allow",
      servers: false,
      requests: [
        { task_id: "a", request_id: "first" },
        { task_id: "b", request_id: "second" },
      ],
    },
  ]);
});

test("only Allow tasks approves the displayed project", async ($, on) => {
  const { press, waitFor, ui, approvals } = await openPane($, on);
  const repository = "/demo/other project";

  const request = (review_project: string) =>
    $.tool.call({ tool: "mcp__subagent-platform__open_panel", review_project });

  await waitFor("conversation");
  await request("/demo/hidden\nfolder");
  expect(await ui.find({ key: "approve-project" })).toBeUndefined();
  await request(repository);
  await press("cancel-project");
  await waitFor("conversation");
  expect(approvals).toEqual([]);
  await request(repository);
  await waitFor("approve-project");
  await request("/demo/replacement");
  expect(await ui.find({ type: "Text", text: repository })).toBeDefined();
  expect((await request(repository)).result).toContain("Opened");
  await press("approve-project");
  await waitFor("conversation");
  expect(approvals).toEqual([{ repository, exact: true }]);
});

test("Conversation holds its place and reads replies only at the live end", async ($, on) => {
  const { press, waitFor, scroll, reply, reads, ui } = await openPane($, on);
  await press("conversation");
  await waitFor("conversation-back");
  expect(reads).toEqual([1]);
  await scroll(-8);
  await waitFor("show-latest");
  reply("Second report");

  await waitFor(
    "Conversation turn",
    ({ options }) =>
      Array.isArray(options) && options.some(({ value }) => value === "2"),
  );

  const reports = async () =>
    (await ui.findAll({ type: "Markdown" })).map((node) => node.props.text);

  expect(await reports()).toEqual(["First report"]);
  expect(reads).toEqual([1]);
  await press("show-latest");
  await waitFor("conversation-back");
  expect(await reports()).toEqual(["First report", "Second report"]);
  expect(reads).toEqual([1, 2]);
  await press("conversation-back");
  await press("task-back");
  reply("Third report");
  await waitFor("task-audit", ({ label }) => String(label).includes("Unread"));
  await press("task-audit");
  await waitFor("conversation");
  expect(reads).toEqual([1, 2]);
  await press("conversation");
  await waitFor("conversation-back");
  expect((await reports()).at(-1)).toBe("Third report");
  expect(reads).toEqual([1, 2, 3]);

  reply("Fourth report");
  await waitFor("chat-read");
  expect(reads).toEqual([1, 2, 3]);
  await scroll(8);
  expect(reads).toEqual([1, 2, 3, 4]);
});

test("file links stay with their reply even when the lists fill the drawing", async ($, on) => {
  const { press, waitFor, ui, reply } = await openPane($, on);

  // The first link fits the preview. The longer paths need the detail page.
  const folder = (turn: number) => `src/${turn}/${"nested/".repeat(24)}`;

  const path = (turn: number, index: number) =>
    `src/${turn}/${"nested/".repeat(300)}${index}/module.ts`;

  for (let turn = 2; turn <= 13; turn++) {
    reply("x".repeat(4980) + `Turn ${turn}`, {
      files: Array.from({ length: 50 }, (_, index) => ({
        path:
          index < 2 ? `${folder(turn)}file #${index}.ts` : path(turn, index),
        status: index === 1 ? "deleted" : "modified",
        source: "tool",
        incomplete: false,
        additions: 1,
        deletions: 0,
      })),
      additions: 50,
      deletions: 0,
    });
  }

  const links = async () =>
    (await ui.findAll({ type: "Markdown" }))
      .map((node) => node.props.text)
      .filter((text) => String(text).includes("file:"));

  await press("conversation");
  await waitFor("more-files-audit-3");

  expect(await links()).toEqual(
    Array.from(
      { length: 12 },
      (_, i) =>
        `[file #0.ts](file:///demo/project/${folder(i + 2)}file%20%230.ts)`,
    ),
  );

  await press("more-files-audit-2");
  expect(await ui.find({ key: "link-files-audit-3-3" })).toBeUndefined();

  for (let turn = 3; turn <= 13; turn++) {
    await press(`more-files-audit-${turn}`);
  }

  await press("next-files-audit-13");
  await press("link-files-audit-13-13");
  await waitFor("copy-path");

  expect(await links()).toEqual([
    `[module.ts](file:///demo/project/${path(13, 13)})`,
  ]);

  await press("page-back");
  await press("disclosure-files-audit-2");

  await waitFor("disclosure-files-audit-2", ({ label }) =>
    String(label).endsWith("collapsed"),
  );

  expect(await ui.find({ key: "link-files-audit-2-3" })).toBeUndefined();
  await waitFor("link-files-audit-3-3");
  await waitFor("link-files-audit-13-13");
});

test("refresh invalidates removal consent when a session can no longer be verified", async ($, on) => {
  const { press, waitFor, ui, removal } = await openPane($, on);
  const toggle = "toggle-delete-session";

  const child = () =>
    ui.find({ type: "Text", text: /Child session child-session/ });

  await press("menu-task");
  await press("task-delete");
  await waitFor("deletion-refresh");
  expect(await child()).toBeUndefined();
  await press(toggle);
  await waitFor("deletion-refresh");
  expect(await child()).toBeDefined();

  removal.available = false;
  await press("deletion-refresh");
  // The previous confirmation must stop working as soon as refresh starts.
  expect(await ui.find({ key: "deletion-refresh" })).toBeUndefined();
  await ui.press({ key: "form-submit" });

  await waitFor("deletion-refresh");
  expect(await child()).toBeUndefined();
  await press("form-submit");
  expect(removal.submitted).toEqual([]);

  // Opting out remains possible. Opting back in must be blocked.
  await press(toggle);
  await waitFor("deletion-refresh");
  await press(toggle);
  await press("form-submit");

  expect(removal.submitted).toEqual([
    {
      task_ids: ["audit"],
      delete_agent_task: false,
      confirmation: "b".repeat(64),
    },
  ]);
});
