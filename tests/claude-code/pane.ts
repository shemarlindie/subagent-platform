import { expect, test } from "claude-code/testing";

import { openPane } from "./fixture.ts";

test("Conversation holds its place and reads replies only at the live end", async ($, on) => {
  const { press, waitFor, scrollUp, reply, reads, ui } = await openPane($, on);
  await press("conversation");
  await waitFor("conversation-back");
  expect(reads).toEqual([1]);
  await scrollUp();
  await waitFor("show-latest");
  reply("Second report");

  await waitFor(
    "Conversation turn",
    ({ options }) => Array.isArray(options) && options.length === 3,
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
  expect(reads).toEqual([1, 2, 3]);
});
