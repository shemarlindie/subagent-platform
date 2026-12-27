import { fixtureProviderCapabilities } from "../../dev/service/fixture-provider-metadata.ts";
import { folderChoice } from "../../src/core/shared/projects/folder-trust.ts";
import type { ModelChoice } from "../../src/core/shared/providers/types.ts";
import {
  applyCodexScope,
  codexFolderTrust,
} from "../../src/providers/codex/service/configuration/folder-trust.ts";
import { codexTaskPolicy } from "../../src/providers/codex/service/configuration/task-policy.ts";
import { codexDefinition } from "../../src/providers/codex/shared/definition.ts";
import { storedOptions } from "../../src/providers/codex/shared/settings.ts";
import {
  openAdvancedTask,
  openManageProjects,
  send,
  startTask,
} from "./console-actions.ts";
import { consoleTools, createRepository, expect, test } from "./fixtures.ts";

test.use({
  consoleWorker: async ({ fixtureProvider: _ }, use) => {
    const projects: Record<string, { trust_level: string }> = {};
    let version = 0;

    /** The project's own settings choose a model with a faster speed. */
    const models = async (repository = ""): Promise<ModelChoice[]> => {
      const trusted = projects[repository]?.trust_level === "trusted";

      return [
        {
          value: "default",
          displayName: "Default",
          resolvedModel: trusted ? "project" : "user",
          description: "",
          ...(trusted && {
            speeds: [{ id: "fast", name: "Fast", description: "" }],
          }),
        },
        { value: "project", displayName: "Project model", description: "" },
        { value: "user", displayName: "User model", description: "" },
      ];
    };

    const folderTrust = codexFolderTrust(async (operation) =>
      operation({
        home: "/demo/test-home",
        async request(method, params) {
          if (method === "config/read") {
            return {
              layers: [
                {
                  name: { type: "user" },
                  version: String(version),
                  config: { projects },
                },
              ],
            };
          }

          expect(method).toBe("config/value/write");
          expect(params.expectedVersion).toBe(String(version));

          const path = JSON.parse(
            String(params.keyPath).slice(
              "projects.".length,
              -".trust_level".length,
            ),
          ) as string;

          projects[path] = { trust_level: folderChoice.parse(params.value) };
          version++;

          return { status: "ok" };
        },
      }),
    );

    await use({
      ...codexDefinition,
      models: (_, repository) => models(repository),
      taskModels: (task) => models(task.repository),
      capabilities: fixtureProviderCapabilities,
      taskPolicy: codexTaskPolicy,
      folderTrust,
      projectSettings: {
        inspect: folderTrust.inspect,
        apply: applyCodexScope,
        clear() {},
      },
      async run({ task }) {
        const options = storedOptions.parse(task.provider_options?.codex);
        const enabled = options.project_config;

        return {
          reply: `Turn ${task.turn}: settings ${enabled ? "on" : "off"}.`,
        };
      },
    });
  },
});

for (const advanced of [false, true]) {
  test(`the ${advanced ? "advanced form" : "composer"} keeps its draft on trust dismissal and starts with the chosen trust`, async ({
    consolePage: page,
    consoleService,
    repository,
  }) => {
    const message = "Check project settings";

    if (advanced) {
      await openAdvancedTask(page, message);
    } else {
      await page.getByRole("button", { name: "New task", exact: true }).click();
      await page.getByRole("textbox", { name: "Task message" }).fill(message);
    }

    const start = page.getByRole("button", { name: "Start task", exact: true });

    const draft = page.getByRole("textbox", {
      name: advanced ? "Description" : "Task message",
      exact: true,
    });

    await start.click();

    const prompt = page.getByRole("dialog", {
      name: "Trust this folder in Codex?",
    });

    await expect(prompt).toContainText(repository);

    if (!advanced) {
      await expect(prompt).toHaveAccessibleDescription(
        /Folder settings can run code automatically.*other Codex sessions using this home/,
      );
    }

    const cancel = prompt.getByRole("button", { name: "Cancel" });
    await expect(cancel).toBeFocused();
    if (advanced) await cancel.click();
    else await page.keyboard.press("Escape");
    await expect(prompt).toHaveCount(0);
    await expect(draft).toHaveValue(message);
    await expect(advanced ? start : draft).toBeFocused();
    await start.click();

    if (advanced) {
      // Wait for the form to read the old version before a second user changes it.
      await expect(prompt).toContainText(repository);

      const call = consoleTools(page, consoleService.origin);

      await call("app_write_folder_trust", {
        provider: "codex",
        repository,
        version: "0",
        choice: "untrusted",
      });

      await prompt
        .getByRole("button", { name: "Trust folder and start" })
        .click();

      const paused = page.getByRole("dialog", {
        name: "Startup paused",
        exact: true,
      });

      await expect(paused.getByRole("alert")).toContainText("settings changed");
      await expect(page.locator("#description")).toHaveValue(message);
      await paused.getByRole("button", { name: "Retry" }).click();

      const refused = page.getByRole("dialog", {
        name: "This folder is marked untrusted",
      });

      await expect(refused).toContainText("Repository skills remain available");
      await refused.getByRole("button", { name: "Open restricted" }).click();
    } else {
      await expect(prompt.locator("footer").getByRole("button")).toHaveText([
        "Cancel",
        "Trust folder and start",
      ]);

      await prompt
        .getByRole("button", { name: "Trust folder and start" })
        .click();
    }

    await expect(
      page.getByRole("region", { name: "Chat history" }),
    ).toContainText(
      advanced ? "Turn 1: settings off." : "Turn 1: settings on.",
    );

    if (!advanced) {
      await openManageProjects(page);
      const menu = page.getByRole("button", { name: "Actions for repository" });
      await menu.click();

      await expect(page.getByRole("menuitem").last()).toHaveText(
        "Remove project",
      );

      await page.getByRole("menuitem", { name: "Codex folder trust…" }).click();

      const manage = page.getByRole("dialog", {
        name: "Codex folder trust",
        exact: true,
      });

      await expect(manage).toContainText("Current status: trusted");
      await manage.getByRole("button", { name: "Mark untrusted" }).click();
      await expect(menu).toBeFocused();
      await menu.press("Enter");
      await page.getByRole("menuitem", { name: "Codex folder trust…" }).click();
      await expect(manage).toContainText("Current status: untrusted");
    }
  });
}

test("delegated starts stay grouped across reloads and release together", async ({
  consolePage: page,
  consoleService,
  repository,
}) => {
  const call = consoleTools(page, consoleService.origin);

  const start = async (description: string, checkout = repository) => {
    const result = await call("start_task", {
      repository: checkout,
      description,
      provider: "codex",
      workspace_strategy: "current_repo",
    });

    expect(result).toMatchObject({ turn: 0, status: "waiting" });

    return result.id as string;
  };

  const open = async (task: string) =>
    page.goto(
      "/?" +
        new URLSearchParams({
          dw_project: repository,
          dw_task: task,
          dw_tab: "chat",
        }),
    );

  await page.setViewportSize({ width: 1280, height: 460 });
  await open(await start("Check the session state"));

  const card = page.getByRole("region", {
    name: "Trust this folder in Codex?",
  });

  const trust = card.getByRole("button", { name: "Trust folder and start" });
  await expect(trust).toBeInViewport({ ratio: 1 });
  const second = await start("Check the config");
  await expect(card).toContainText("Check the config");
  await expect(trust).toBeInViewport({ ratio: 1 });

  const needs = page.getByRole("button", {
    name: "Needs you 1 project review",
    exact: true,
  });

  await needs.click();
  const group = page.getByRole("dialog", { name: "Needs you" });
  await expect(group).toContainText("Check the session state");
  await expect(group).toContainText("Check the config");

  const other = repository + "-other";
  await createRepository(other);
  await call("app_register_project", { repository: other });
  await start("Review the other project", other);
  await group.getByRole("button", { name: /repository-other/ }).press("Enter");

  const active = group.getByRole("region");
  await expect(active).toContainText("Review the other project");

  // A decision in another panel replaces the request for this same task.
  await call("app_write_folder_trust", {
    provider: "codex",
    repository: other,
    version: "0",
    choice: "trusted",
  });

  await expect(active.getByRole("button", { name: "Continue" })).toBeVisible();
  await active.getByRole("button", { name: "Decline" }).press("Enter");
  await expect(active).toContainText("Check the config");
  const close = group.getByRole("button", { name: "Close" });
  await expect(close).toBeFocused();
  await close.click();
  await page.reload();

  await expect(card).toContainText(repository);
  await trust.click();
  const history = page.getByRole("region", { name: "Chat history" });
  await expect(history).toContainText("Turn 1: settings on.");
  await expect(needs).toHaveCount(0);
  await open(second);
  await expect(history).toContainText("Turn 1: settings on.");
  await send(page, "Continue in the approved folder");
  await expect(history).toContainText("Turn 2: settings on.");
});

test("the open task and New task form follow a folder trust change in Manage projects", async ({
  consolePage: page,
}) => {
  const trustFolder = async (choice: string) => {
    await openManageProjects(page);
    await page.getByRole("button", { name: "Actions for repository" }).click();
    await page.getByRole("menuitem", { name: "Codex folder trust…" }).click();
    await page.getByRole("button", { name: choice, exact: true }).click();
    await page.getByRole("button", { name: "Tasks", exact: true }).click();
  };

  await startTask(page, "Check project settings");
  await page.getByRole("button", { name: "Trust folder and start" }).click();
  await page.getByRole("button", { name: /Default model/ }).click();

  const settings = page.getByRole("dialog", { name: "Task settings" });
  const speed = settings.getByText("Speed", { exact: true });

  await expect(speed).toBeVisible();
  await page.keyboard.press("Escape");

  await trustFolder("Mark untrusted");
  await page.getByRole("button", { name: /Default model/ }).click();
  await expect(settings).toBeVisible();
  await expect(speed).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "New task", exact: true }).click();
  const options = page.getByRole("group", { name: "Task options" });
  // A refusal blocks fresh discovery. This owner has no cached catalog.
  await expect(options).toContainText("Default model");
  await expect(options).not.toContainText("Project model");
  await trustFolder("Trust folder");
  await expect(options).toContainText("Project model");
});
