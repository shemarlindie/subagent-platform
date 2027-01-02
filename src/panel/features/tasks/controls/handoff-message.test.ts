import { expect, test } from "vitest";

import { task } from "../../../app/state/controller-test-harness.ts";
import { handoffMessage } from "./handoff-message.ts";

test("only a whole-task handoff includes the latest reply when the selected reply is missing", () => {
  const item = {
    ...task("one"),
    branch: "agent/task-one",
    description: "Review authentication handlers.",
    reply: { turn: 1, text: "Latest reply." },
  };

  const selected = handoffMessage(item, { id: 'older-"reply' });
  expect(selected).toContain(JSON.stringify('older-"reply'));
  expect(selected).toContain(item.branch);
  expect(selected).toContain("list_messages");
  expect(selected).not.toContain(item.reply.text);

  const whole = handoffMessage(item);
  expect(whole).toContain(item.description);
  expect(whole).toContain(item.reply.text);
  expect(whole).toContain("list_messages");
  expect(whole).toContain("send_message");
});
