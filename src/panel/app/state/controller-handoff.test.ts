import assert from "node:assert/strict";

import { test } from "vitest";

import { deferred, setup, task } from "./controller-test-harness.ts";

const reply = { id: "reply", text: "Selected reply evidence." };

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

  controller.prepareHandoff(selected.id, reply);
  controller.dialogs.saveDraft("handoff", { message: "Old unsent draft." });
  controller.dismiss();

  controller.prepareHandoff(selected.id, {
    ...reply,
    text: "Updated reply evidence.",
  });

  const message = controller.dialogs.draft("handoff")?.message;
  assert.ok(typeof message === "string");
  assert.match(message, /Updated reply evidence\./);
  assert.doesNotMatch(message, /Old unsent draft/);
});

test("a stale task cannot reopen a handoff after a scope change", async () => {
  const { controller, selected } = await startInChat();

  controller.prepareHandoff(selected.id, reply);
  assert.equal(controller.getSnapshot().dialog?.kind, "handoff");

  controller.applyScope(
    { panel_scope: { conversation_id: "new-chat", repository: "/repo/a" } },
    false,
  );

  assert.equal(controller.getSnapshot().dialog, undefined);
  controller.prepareHandoff(selected.id, reply);
  assert.equal(controller.getSnapshot().dialog, undefined);
});

test("a closed panel cannot prepare a handoff for a listed task", async () => {
  const { controller, selected } = await startInChat();
  controller.dispose();
  controller.prepareHandoff(selected.id, reply);

  assert.equal(controller.getSnapshot().dialog, undefined);
});

test("prepareHandoff does not open during submission", async () => {
  const { controller, selected } = await startInChat();
  controller.open({ kind: "delete", task: selected });
  const gate = deferred<void>();
  const submitting = controller.submit(() => gate.promise);
  assert.equal(controller.getSnapshot().busy, true);

  controller.prepareHandoff(selected.id, reply);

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

  controller.prepareHandoff(selected.id, reply);

  assert.equal(controller.getSnapshot().dialog, undefined);
});
