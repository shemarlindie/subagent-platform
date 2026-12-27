import assert from "node:assert/strict";

import { test } from "vitest";

import { deferred, setup, task } from "./controller-test-harness.ts";

async function startInChat() {
  const { controller, transport } = setup(true);
  const selected = task("task-1", "/repo/a", "thread-one");

  transport.context = {
    panel_scope: { conversation_id: "thread-one", repository: "/repo/a" },
  };

  transport.tasks = [selected];
  await controller.start();

  return { controller, selected };
}

test("preparing a handoff replaces an older draft for the target", async () => {
  const { controller, selected } = await startInChat();

  controller.prepareHandoff(
    selected,
    { kind: "reply", id: "reply" },
    "Selected reply evidence.",
  );

  assert.match(
    String(controller.dialogs.draft("handoff")?.message),
    /Selected reply evidence\./,
  );

  controller.dialogs.saveDraft("handoff", { message: "Old unsent draft." });
  controller.dismiss();

  controller.prepareHandoff(
    selected,
    { kind: "reply", id: "reply" },
    "Updated reply evidence.",
  );

  assert.match(
    String(controller.dialogs.draft("handoff")?.message),
    /Updated reply evidence\./,
  );

  assert.doesNotMatch(
    String(controller.dialogs.draft("handoff")?.message),
    /Old unsent draft/,
  );

  controller.dismiss();
});

test("prepareHandoff rejects a stale task after scope changes and after disposal", async () => {
  const { controller, transport } = setup(true);
  const stale = task("old-task", "/repo/a", "old-chat");
  transport.tasks = [stale];

  transport.context = {
    panel_scope: { conversation_id: "old-chat", repository: "/repo/a" },
  };

  await controller.start();

  controller.prepareHandoff(
    stale,
    { kind: "reply", id: "old-reply" },
    "Old chat evidence.",
  );

  assert.equal(controller.getSnapshot().dialog?.kind, "handoff");

  controller.applyScope(
    { panel_scope: { conversation_id: "new-chat", repository: "/repo/a" } },
    false,
  );

  assert.equal(controller.getSnapshot().dialog, undefined);

  controller.prepareHandoff(
    stale,
    { kind: "reply", id: "old-reply" },
    "Old chat evidence.",
  );

  assert.equal(controller.getSnapshot().dialog, undefined);
  controller.dispose();

  controller.prepareHandoff(
    stale,
    { kind: "reply", id: "old-reply" },
    "Old chat evidence.",
  );

  assert.equal(controller.getSnapshot().dialog, undefined);
});

test("prepareHandoff does not open during submission", async () => {
  const { controller, selected } = await startInChat();
  controller.open({ kind: "delete", task: selected });
  const gate = deferred<void>();
  const submitting = controller.submit(() => gate.promise);
  assert.equal(controller.getSnapshot().busy, true);

  controller.prepareHandoff(
    selected,
    { kind: "reply", id: "reply" },
    "Reply evidence.",
  );

  assert.equal(controller.getSnapshot().dialog?.kind, "delete");
  gate.resolve();
  await submitting;
  assert.equal(controller.getSnapshot().dialog, undefined);
});

test("global mode cannot prepare a targeted handoff for a listed task", async () => {
  const { controller, transport } = setup(true);
  const selected = task("task-1");
  transport.tasks = [selected];
  await controller.start();
  assert.equal(controller.getSnapshot().conversation, undefined);

  controller.prepareHandoff(
    selected,
    { kind: "reply", id: "reply" },
    "Reply evidence.",
  );

  assert.equal(controller.getSnapshot().dialog, undefined);
});
