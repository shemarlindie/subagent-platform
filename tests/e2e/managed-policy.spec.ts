import type { ProviderPolicy } from "../../src/core/shared/providers/types.ts";
import { openAdvancedTask, send, startTask } from "./console-actions.ts";
import { consoleTools, expect, test } from "./fixtures.ts";

const managedPolicy: ProviderPolicy = {
  managed: true,
  blocked: [
    {
      value: "bypassPermissions",
      fallback: "default",
      reason: "Disabled by managed policy",
    },
  ],
  available_models: ["fixture-fast"],
  available_models_match: "prefix",
  notes: [],
};

let policy: ProviderPolicy | undefined;

test.use({
  fixtureProvider: {
    turnDelayMs: 0,
    replyPaceMs: 0,
    policy: async () => policy,
  },
});

test("a model that managed policy later excludes gives way to the default, and the panel shows its limits", async ({
  consolePage: page,
  consoleService,
}) => {
  policy = undefined;

  // A custom model can only be saved through the service, as Settings offers
  // the worker's own models. Settings warns on the provider's row, and new
  // tasks use the profile's.
  await consoleTools(page, consoleService.origin)("update_settings", {
    set: {
      models: {
        providers: { fixture: { model: "retired-model" } },
        profiles: { implementer: { model: "retired-model" } },
      },
    },
  });

  await page.reload();

  const history = page.getByRole("region", { name: "Chat history" });
  const limit = "Managed policy doesn't allow retired-model.";
  const taskSettings = page.getByRole("list", { name: "Task settings" });

  await startTask(page, "First task");
  // Enter steers a running turn, so the follow-up waits for this one to end.
  await expect(history).toContainText("Fixture session turn: 1.");
  await expect(page.getByRole("note")).toHaveCount(0);
  await expect(taskSettings).toContainText("retired-model");

  // The running task moves to the default on its next turn.
  policy = managedPolicy;
  await send(page, "Follow up");
  await expect(page.getByRole("note")).toContainText(limit);
  await expect(taskSettings).not.toContainText("retired-model");

  await taskSettings.getByRole("button", { name: /^Worker profile/ }).click();
  const popover = page.getByRole("dialog", { name: "Task settings" });

  await expect(
    popover.getByText("retired-model", { exact: true }),
  ).toBeVisible();

  await expect(popover.getByText(limit, { exact: true })).toBeVisible();

  // Limits reach the panel with its next read of the worker.
  await page.reload();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: "Model defaults", exact: true }).click();

  await expect(
    page
      .getByRole("tabpanel", { name: "Model defaults" })
      .getByText(/doesn't allow this model/),
  ).toBeVisible();

  await expect(
    page.getByRole("combobox", { name: "Fixture model", exact: true }),
  ).toHaveAccessibleDescription(/doesn't allow this model/);

  await page.getByRole("button", { name: "Tasks", exact: true }).click();

  // A typed model outside the allowlist can't start.
  await openAdvancedTask(page, "Advanced task");
  const dialog = page.getByRole("dialog");

  await dialog
    .getByRole("combobox", { name: "Model", exact: true })
    .fill("retired-model");

  await dialog.getByRole("button", { name: "Start task", exact: true }).click();

  await expect(
    dialog.getByText("Managed policy doesn't allow this model."),
  ).toBeVisible();

  // A mode policy turns off stays listed, locked with the reason.
  await dialog
    .getByRole("combobox", { name: "Permission mode", exact: true })
    .click();

  const locked = page.getByRole("option", { name: /Bypass/ });
  await expect(locked).toHaveAttribute("aria-disabled", "true");
  await expect(locked).toContainText("Disabled by managed policy");
  await page.keyboard.press("Escape");

  await page.keyboard.press("Escape");

  // The composer shows and runs the default, and says why.
  await page.getByRole("button", { name: "New task", exact: true }).click();
  await page.getByRole("button", { name: /^Edit Default model/ }).click();

  await page.getByRole("combobox", { name: /^Model: / }).click();

  await expect(
    page.getByText("Managed policy limits these models."),
  ).toBeVisible();

  await page.keyboard.press("Escape");

  await page.getByRole("textbox", { name: "Task message" }).fill("Second task");
  await page.getByRole("button", { name: "Start task", exact: true }).click();
  await expect(history).toContainText("Second task");
  await expect(page.getByRole("note")).toContainText(limit);
  await expect(taskSettings).not.toContainText("retired-model");

  await page.getByRole("tab", { name: "Activity", exact: true }).click();

  await expect(
    page.getByRole("tabpanel", { name: "Activity" }).getByText(limit),
  ).toBeVisible();
});

test("picking the saved model explicitly requires correction if policy changes", async ({
  consolePage: page,
  consoleWorker,
  consoleService,
}) => {
  policy = undefined;
  const call = consoleTools(page, consoleService.origin);

  await call("update_settings", {
    set: {
      models: {
        profiles: { implementer: { model: "fixture:fixture-default" } },
      },
    },
  });

  await page.getByRole("button", { name: "New task", exact: true }).click();
  await page.getByRole("button", { name: /^Edit Fixture Default/ }).click();
  const model = page.getByRole("combobox", { name: /^Model:/ });
  await model.click();
  await page.getByRole("option", { name: /^Fixture Default/ }).click();

  // Policy changes between the catalog read and submission.
  policy = managedPolicy;
  consoleWorker.models = async () => [];

  await page
    .getByRole("textbox", { name: "Task message" })
    .fill("Run this once");

  const start = page.getByRole("button", { name: "Start task", exact: true });
  await start.click();

  await expect(
    page.getByText("Managed policy doesn't allow this model."),
  ).toBeVisible();

  await model.click();
  await page.getByRole("option", { name: /^Default/ }).click();
  await start.click();

  await expect(page.getByRole("note")).toContainText(
    "Managed policy doesn't allow fixture-default.",
  );
});
