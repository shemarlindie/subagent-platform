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

  first.reject(new Error("First save failed"));
  await second.started;
  const pending = controller.getSnapshot();
  const third = transport.holdNext("update_settings");
  second.reject(new Error("Second save failed"));
  await Promise.all([on, off]);
  expect(sent).toHaveLength(1);

  await third.started;
  third.reject(new Error("Last save failed"));
  await onAgain;

  expect(pending.panelSettings[key]).toBe(true);
  expect(pending.actionFailure).toBeUndefined();

  const { panelSettings, actionFailure } = controller.getSnapshot();
  expect(panelSettings[key]).toBe(false);
  expect(actionFailure).toContain("Last save failed");
});
