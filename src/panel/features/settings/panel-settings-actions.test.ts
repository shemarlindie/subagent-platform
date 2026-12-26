import { expect, test } from "vitest";

import { flush, setup } from "../../app/state/controller-test-harness.ts";

test("only the last failed wrap save can roll back a repeated choice", async () => {
  const { controller, transport } = setup();
  const key = "attachment_wrap_lines";
  const first = transport.holdNext("update_settings");
  const on = controller.panelSettings.set(key, true);
  await first.started;

  const second = transport.holdNext("update_settings");
  const off = controller.panelSettings.set(key, false);
  const onAgain = controller.panelSettings.set(key, true);
  await flush();
  const sent = transport.calls.filter(({ name }) => name === "update_settings");
  expect.soft(sent).toHaveLength(1);

  first.reject(new Error("First save failed"));
  await second.started;
  const pending = controller.getSnapshot();
  expect.soft(pending.panelSettings[key]).toBe(true);
  expect.soft(pending.actionFailure).toBeUndefined();

  transport.handler = (name) => {
    if (name === "update_settings") throw new Error("Last save failed");
  };

  second.reject(new Error("Second save failed"));
  await Promise.all([on, off, onAgain]);

  const { panelSettings, actionFailure } = controller.getSnapshot();
  expect(panelSettings[key]).toBe(false);
  expect(actionFailure).toContain("Last save failed");
});
