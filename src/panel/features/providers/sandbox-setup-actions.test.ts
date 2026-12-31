import { expect, test } from "vitest";

import {
  defaults,
  FakeTransport,
} from "../../app/state/controller-test-harness.ts";
import { Controller } from "../../app/state/controller.ts";
import { setupButtons } from "./sandbox-setup-actions.ts";

const setup = {
  provider: "codex",
  options: [
    { value: "elevated", label: "Set up sandbox" },
    { value: "unelevated", label: "Continue without administrator access" },
  ],
};

test("a setup is followed to its end, then the warning's sources are reread", async () => {
  const transport = new FakeTransport();
  const error = "The administrator prompt was declined.";

  const results = [
    { running: true },
    { running: false, error },
    { running: false },
  ];

  let sections: unknown[] = [{ id: "before" }];

  transport.handler = (name) => {
    if (name === "app_set_up_sandbox") return results.shift();

    // Each read returns new values, as when another panel saved some.
    return name === "app_get_settings"
      ? { values: { ...defaults }, sections }
      : undefined;
  };

  const controller = new Controller(transport);
  await controller.panelSettings.open();

  const settings = () => {
    const { dialog } = controller.getSnapshot();

    return dialog?.kind === "settings" ? dialog.settings : undefined;
  };

  const opened = settings()?.values;
  const status = () => controller.getSnapshot().sandboxSetup.codex;
  const labels = () => setupButtons(setup, status()).map(({ label }) => label);

  expect(labels()).toEqual(["Set up sandbox"]);
  const running = controller.sandboxSetup.start("codex", "elevated");
  expect(labels()).toEqual(["Setting up sandbox…"]);
  // A second press starts nothing.
  await controller.sandboxSetup.start("codex", "elevated");
  await running;

  expect(status()).toEqual({ running: false, error });
  expect(labels()).toEqual(setup.options.map(({ label }) => label));

  sections = [{ id: "after" }];
  await controller.sandboxSetup.start("codex", "unelevated");

  expect(status()).toEqual({ running: false });
  expect(settings()?.sections).toEqual(sections);
  // Edits count from the values the page opened with.
  expect(settings()?.values).toBe(opened);
  expect(controller.getSnapshot().workersLoaded).toBe(true);

  expect(
    transport.calls
      .filter(({ name }) => name === "app_set_up_sandbox")
      .map(({ args }) => args),
  ).toEqual([
    { provider: "codex", option: "elevated" },
    { provider: "codex" },
    { provider: "codex", option: "unelevated" },
  ]);
});

test("a lost connection isn't reported as a failed setup", async () => {
  const transport = new FakeTransport();
  const results = [{ running: true }];

  transport.handler = (name) => {
    if (name !== "app_set_up_sandbox") return undefined;

    return results.shift() ?? Promise.reject(new Error("Disconnected"));
  };

  const controller = new Controller(transport);

  await expect(
    controller.sandboxSetup.start("codex", "elevated"),
  ).rejects.toThrow("Disconnected");

  const status = controller.getSnapshot().sandboxSetup.codex;
  expect(setupButtons(setup, status)).toEqual([setup.options[0]]);
});
