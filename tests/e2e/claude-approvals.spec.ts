import { fixtureProviderCapabilities } from "../../dev/service/fixture-provider-metadata.ts";
import { claudeProjectSettings } from "../../src/providers/claude/service/configuration/project-settings.ts";
import { claudeTaskPolicy } from "../../src/providers/claude/service/configuration/task-policy.ts";
import { claudeDefinition } from "../../src/providers/claude/shared/definition.ts";
import { readClaudeTaskOptions } from "../../src/providers/claude/shared/task-options.ts";
import { startTask } from "./console-actions.ts";
import { consoleTools, expect, test } from "./fixtures.ts";

test.use({
  consoleWorker: async ({ fixtureProvider: _ }, use) => {
    await use({
      ...claudeDefinition,
      projectSettings: claudeProjectSettings(() => {}),
      taskPolicy: claudeTaskPolicy,
      capabilities: fixtureProviderCapabilities,
      async run({ task, signal, input }) {
        const { claude_policy } = readClaudeTaskOptions(task);

        if (claude_policy.user_mcp) {
          await input("Read", {}, signal, {
            description: "Hold this turn while access changes.",
            approveLabel: "Finish this turn",
          });
        }

        return {
          reply: claude_policy.user_mcp
            ? "With external servers"
            : "Platform tools only",
        };
      },
    });
  },
});

test("a profile model blocked after approval falls back with a Chat notice", async ({
  consolePage: page,
  consoleWorker,
  consoleService,
}) => {
  await consoleTools(page, consoleService.origin)("update_settings", {
    set: { models: { profiles: { implementer: { model: "claude:opus" } } } },
  });

  await startTask(page, "Check the release");

  const prompt = page.getByRole("dialog", {
    name: "Allow Claude project settings?",
  });

  await prompt.getByRole("checkbox").uncheck();

  consoleWorker.policy = async () => ({
    managed: true,
    blocked: [],
    available_models: ["haiku"],
    notes: [],
  });

  await prompt.getByRole("button", { name: "Allow and start" }).click();

  await expect(page.getByRole("note")).toContainText(
    "Managed policy doesn't allow opus.",
  );

  await expect(
    page.getByRole("region", { name: "Chat history" }),
  ).toContainText("Platform tools only");
});

test("a delegated MCP opt-out follows the pending group between Chat and Needs you", async ({
  consolePage: page,
  consoleService,
  repository,
}) => {
  const call = consoleTools(page, consoleService.origin);

  const start = (description: string) =>
    call("start_task", {
      description,
      repository,
      provider: "claude",
      workspace_strategy: "current_repo",
    });

  const { id } = await start("Inspect the page");

  await page.goto(
    "/?" + new URLSearchParams({ dw_task: id, dw_tab: "details" }),
  );

  await page.getByRole("button", { name: "Review in Chat" }).click();
  await expect(page.getByRole("tab", { name: "Chat" })).toBeFocused();

  const chat = page.getByRole("region", {
    name: "Allow Claude project settings?",
  });

  await chat.getByRole("checkbox").uncheck();
  await start("Check the styles");
  await expect(chat).toContainText("Check the styles");

  const needs = page.getByRole("button", { name: /^Needs you/ });
  const queue = page.getByRole("dialog", { name: "Needs you" });
  await needs.click();
  await expect(queue.getByRole("checkbox")).not.toBeChecked();
  await page.keyboard.press("Escape");
  await page.getByRole("combobox", { name: "Project scope" }).click();
  await page.getByRole("option").filter({ hasText: repository }).click();
  await needs.click();
  await expect(queue.getByRole("checkbox")).not.toBeChecked();
  await queue.getByRole("button", { name: "Allow and start" }).click();

  await expect(
    page.getByRole("region", { name: "Chat history" }),
  ).toContainText("Platform tools only");

  expect(await call("app_list_project_approvals", {})).toMatchObject([
    { repository, servers: false },
  ]);
});

test("a checkout keeps the saved server choice through pauses and revocation offers to stop work", async ({
  consolePage: page,
  inProcessService,
  repository,
}) => {
  const call = consoleTools(page, inProcessService.origin);

  const prompt = page.getByRole("dialog", {
    name: "Allow Claude project settings?",
  });

  const offer = prompt.getByRole("checkbox");
  await startTask(page, "Review the release");
  await expect(offer).toBeChecked();
  await offer.click();

  await expect(
    prompt.getByText("Personal, plugin and cloud MCP servers stay off too."),
  ).toBeVisible();

  // Losing access replaces the settings prompt. Restoring it must not start the draft.
  const allow = prompt.getByRole("button", { name: "Allow and start" });
  const access = page.getByRole("alertdialog");

  await call("app_remove_project", { repository });
  inProcessService.announceChange();

  await expect(
    page.getByText("Choose checkout", { exact: true }),
  ).toBeVisible();

  await allow.click();
  await access.getByRole("button", { name: "Add project" }).click();

  await expect(page.getByRole("textbox", { name: "Task message" })).toHaveValue(
    "Review the release",
  );

  await page.getByRole("button", { name: "Start task", exact: true }).click();
  await expect(offer).not.toBeChecked();

  // A policy change invalidates the request and issues a fresh approval after retry.
  await call("app_update_settings", {
    set: { providers: { claude: { subagents: false } } },
  });

  await allow.click();
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(offer).not.toBeChecked();
  await allow.click();

  await expect(
    page.getByRole("region", { name: "Chat history" }),
  ).toContainText("Platform tools only");

  const details = page.getByRole("tab", { name: "Details" });

  const approvals = page.getByRole("dialog", {
    name: "Claude project approval",
    exact: true,
  });

  const link = page.getByRole("button", {
    name: "Claude project approval",
    exact: true,
  });

  await details.click();

  await expect(
    page.getByText("Turn 1 · Platform MCP tools only"),
  ).toBeVisible();

  await link.click();
  await expect(approvals).toContainText(repository);

  const servers = approvals.getByRole("switch", {
    name: "Allow project MCP servers",
  });

  await expect(servers).not.toBeChecked();
  await servers.click();
  await page.keyboard.press("Escape");
  const keep = page.getByRole("button", { name: "Keep editing" });
  await expect(keep).toBeFocused();
  await keep.press("Enter");
  await expect(servers).toBeFocused();
  await expect(servers).toBeChecked();
  await approvals.getByRole("button", { name: "Discard" }).click();
  await expect(servers).not.toBeChecked();
  await servers.click();
  await approvals.getByRole("button", { name: "Save", exact: true }).click();

  await expect(
    approvals.getByText("Project MCP servers allowed", { exact: true }),
  ).toBeVisible();

  await expect(servers).toBeFocused();

  await page.keyboard.press("Escape");
  await page.reload();
  await link.click();
  await expect(servers).toBeChecked();

  const integrations = (user_mcp: boolean) =>
    call("app_update_settings", {
      set: { providers: { claude: { user_mcp } } },
    });

  await integrations(false);
  await expect(servers).toBeDisabled();
  await expect(servers).toBeChecked();
  await expect(approvals).toContainText("Use MCP servers is off.");
  await integrations(true);
  await expect(servers).toBeEnabled();
  await expect(servers).toBeChecked();
  await page.keyboard.press("Escape");

  await startTask(page, "Hold for revocation");

  await expect(
    page.getByRole("button", { name: "Finish this turn" }),
  ).toBeVisible();

  await details.click();
  await link.click();

  const revoke = approvals.getByRole("button", {
    name: "Revoke approval",
  });

  const confirmation = page.getByRole("dialog", {
    name: "Revoke approval?",
  });

  await servers.click();
  await revoke.click();
  await expect(confirmation.getByRole("code")).toHaveText(repository);
  await confirmation.getByRole("button", { name: "Cancel" }).click();
  await expect(servers).not.toBeChecked();
  await revoke.click();

  await confirmation
    .getByRole("button", { name: "Revoke", exact: true })
    .click();

  await expect(approvals).toContainText("No saved approval");
  await approvals.getByRole("button", { name: "Stop now" }).click();
  await expect(approvals).not.toContainText("Work in progress");
  await page.keyboard.press("Escape");
  await startTask(page, "Ask again");
  await expect(offer).toBeChecked();
});
