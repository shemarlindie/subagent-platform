import { fixtureProviderCapabilities } from "../../dev/service/fixture-provider-metadata.ts";
import { claudeProjectSettings } from "../../src/providers/claude/service/configuration/project-settings.ts";
import { claudeTaskPolicy } from "../../src/providers/claude/service/configuration/task-policy.ts";
import { claudeDefinition } from "../../src/providers/claude/shared/definition.ts";
import { readClaudeTaskOptions } from "../../src/providers/claude/shared/task-options.ts";
import { startTask } from "./console-actions.ts";
import { expect, test } from "./fixtures.ts";
import { startConsoleService } from "./server.ts";

test.use({
  inProcessService: async ({ fixtureProvider: _ }, use) => {
    const service = await startConsoleService({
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

    try {
      await use(service);
    } finally {
      await service.close();
    }
  },
});

test("a checkout keeps the saved server choice through pauses and revocation offers to stop work", async ({
  consolePage: page,
  consoleService,
  repository,
}) => {
  const prompt = page.getByRole("dialog", {
    name: "Allow Claude project settings?",
  });

  const offer = prompt.getByRole("checkbox");
  await startTask(page, "Review the release");
  await expect(offer).toBeChecked();
  await offer.click();

  await expect(prompt).toContainText(
    "Personal, plugin and cloud MCP servers stay off too.",
  );

  await prompt.getByRole("button", { name: "Allow and start" }).click();

  await expect(
    page.getByRole("region", { name: "Chat history" }),
  ).toContainText("Platform tools only");

  const details = page.getByRole("tab", { name: "Details" });
  const approvals = page.getByRole("dialog", { name: "Project approvals" });

  const link = page.getByRole("button", {
    name: "Project approvals",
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
  await approvals.getByRole("button", { name: "Discard" }).click();
  await expect(servers).not.toBeChecked();
  await servers.click();
  await approvals.getByRole("button", { name: "Save", exact: true }).click();
  await expect(approvals).toContainText("Project MCP servers allowed");
  await page.keyboard.press("Escape");
  await page.reload();
  await link.click();
  await expect(servers).toBeChecked();

  // Another client changes the global switch while the checkout is open.
  const integrations = async (user_mcp: boolean) => {
    const response = await page.request.post("/api/tools/app_update_settings", {
      data: { set: { providers: { claude: { user_mcp } } } },
      headers: { Origin: consoleService.origin, "X-Subagent-Platform": "1" },
    });

    await expect(response).toBeOK();
  };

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
    name: "Revoke project settings",
  });

  await revoke.click();
  await approvals.getByRole("button", { name: "Cancel" }).click();
  await expect(servers).toBeChecked();
  await revoke.click();
  await approvals.getByRole("button", { name: "Revoke", exact: true }).click();
  await expect(approvals).toContainText("No approved checkouts.");
  await approvals.getByRole("button", { name: "Stop now" }).click();
  await expect(approvals).not.toContainText("Work in progress");
  await page.keyboard.press("Escape");
  await startTask(page, "Ask again");
  await expect(offer).toBeChecked();
  await prompt.getByRole("button", { name: "Cancel" }).click();

  await expect(page.getByRole("textbox", { name: "Task message" })).toHaveValue(
    "Ask again",
  );
});
