import { mkdir, readdir, symlink } from "node:fs/promises";
import { join } from "node:path";

import type { Page } from "@playwright/test";

import {
  openAdvancedTask,
  openManageProjects,
  selectWorktree,
  startTaskWithReply,
} from "./console-actions.ts";
import {
  consoleTools,
  expect,
  expectUnobscured,
  requiredAttribute,
  test,
  visibleBox,
} from "./fixtures.ts";

async function openDeleteTask(page: Page) {
  await page.getByRole("button", { name: "Task actions" }).click();

  await page
    .getByRole("menuitem", { name: "Delete task", exact: true })
    .click();

  return page.getByRole("dialog", { name: "Delete task?", exact: true });
}

/** Hold the next deletion request until the pending controls have been checked. */
async function whileDeletionPending(
  page: Page,
  tool: string,
  start: () => Promise<void>,
  check: () => Promise<void>,
) {
  const url = `**/api/tools/${tool}`;
  const release = Promise.withResolvers<void>();
  let resumed: Promise<void> | undefined;

  await page.route(
    url,
    (route) => {
      resumed = release.promise.then(() => route.continue());

      return resumed;
    },
    { times: 1 },
  );

  try {
    await start();
    await expect.poll(() => !!resumed).toBe(true);
    await check();
  } finally {
    release.resolve();

    // Removing the route while continue is pending can resume it twice.
    try {
      await resumed;
    } finally {
      await page.unroute(url);
    }
  }
}

const tasks = (page: Page) =>
  page.getByRole("complementary", { name: "Delegated tasks" });

test("delete a running task, which stops it first", async ({
  consolePage: page,
  consoleService,
  repository,
}) => {
  const linkedRoot = join(consoleService.directory, "worktrees");
  const actualRoot = join(consoleService.directory, "actual-worktrees");
  await mkdir(actualRoot);

  await symlink(
    actualRoot,
    linkedRoot,
    process.platform === "win32" ? "junction" : "dir",
  );

  await openAdvancedTask(page, "Delete while running [fixture:wait ms=60000]");
  await selectWorktree(page);
  await page.getByRole("button", { name: "Start task", exact: true }).click();
  const history = page.getByRole("region", { name: "Chat history" });
  await expect(history).toContainText("Fixture worker running turn 1");
  const row = tasks(page).getByRole("button", { name: /Delete while running/ });
  const taskId = await requiredAttribute(row, "data-task");
  // The only worktree is the task's, named from its title.
  const [name] = await readdir(actualRoot);
  if (!name) throw new Error("The task has no worktree.");
  const worktree = join(actualRoot, name);
  const confirmation = await openDeleteTask(page);

  const details = confirmation.getByRole("region", {
    name: "Removal details",
  });

  await expect(details).toContainText(taskId);

  await expect(details.getByRole("list", { name: "Pending work" })).toHaveText(
    "Stop the current turn",
  );

  await expect(details).toContainText(
    "Worktree folder and all contents, including uncommitted files:",
  );

  await expect(details).toContainText(worktree);
  await expect(details).toContainText(`agent/${name}`);
  await expect(details).toContainText(repository);

  await expect(
    details.getByRole("list", { name: "Will remain" }),
  ).toContainText("Provider session");

  const linkInfo = details.getByRole("button", {
    name: `Symbolic links for ${worktree}`,
    exact: true,
  });

  await linkInfo.focus();
  await linkInfo.press("Enter");

  const linkNote = page.getByRole("dialog", {
    name: `Symbolic links for ${worktree}`,
    exact: true,
  });

  await expect(linkNote).toContainText(`Symbolic link${linkedRoot}`);
  await expect(linkNote).toContainText(`Resolved target${actualRoot}`);
  await linkInfo.press("Escape");
  await expect(linkNote).toHaveCount(0);

  const resources = details.getByRole("list", {
    name: "Selected task resources",
  });

  const taskNode = await details
    .getByText(taskId, { exact: true })
    .elementHandle();

  const beforeToggle = await visibleBox(resources);

  const agentTask = confirmation.getByRole("switch", {
    name: "Also delete the agent task",
  });

  const remove = confirmation.getByRole("button", {
    name: "Delete task",
    exact: true,
  });

  await whileDeletionPending(
    page,
    "app_preview_task_deletion",
    () => agentTask.check(),
    async () => {
      await expect(remove).toBeDisabled();
      expect(await taskNode.evaluate((node) => node.isConnected)).toBe(true);
      expect(await visibleBox(resources)).toEqual(beforeToggle);
    },
  );

  await expect(details).toContainText(
    `Session transcript: fixture:${join(linkedRoot, name)}`,
  );

  await expect(
    details.getByRole("list", { name: "Will remain" }),
  ).not.toContainText("Provider session");

  // Long removal details share the dialog's scroll, including over the list.
  await page.setViewportSize({ width: 360, height: 600 });

  await details.getByText(taskId, { exact: true }).hover();
  const top = (await visibleBox(details)).y;
  await page.mouse.wheel(0, 150);

  await expect
    .poll(async () => (await visibleBox(details)).y)
    .toBeLessThan(top);

  for (const name of ["Cancel", "Delete task"]) {
    await expect(
      confirmation.getByRole("button", { name, exact: true }),
    ).toBeInViewport({ ratio: 1 });
  }

  await whileDeletionPending(
    page,
    "app_delete_tasks",
    () => remove.click(),
    async () => {
      await expect(agentTask).toBeDisabled();

      await expect(
        confirmation.getByRole("button", { name: "Refresh removal list" }),
      ).toBeDisabled();
    },
  );

  await expect(confirmation).toHaveCount(0);
  await expect(row).toHaveCount(0);
  await page.reload();
  await expect(row).toHaveCount(0);
});

test.describe("when the session location cannot be verified", () => {
  test.use({ fixtureProvider: { sessionDeletionUnavailable: true } });

  test("unverified sessions stay while the local task can still be deleted", async ({
    consolePage: page,
    consoleService,
  }) => {
    await startTaskWithReply(
      page,
      "Delete local record with an unverified session",
    );

    const row = tasks(page).getByRole("button", {
      name: /Delete local record with an unverified session/,
    });

    const taskId = await requiredAttribute(row, "data-task");

    await page.route(
      "**/api/tools/app_preview_task_deletion",
      (route) => route.abort(),
      { times: 1 },
    );

    const confirmation = await openDeleteTask(page);

    const details = confirmation.getByRole("region", {
      name: "Removal details",
    });

    await expect(details.getByRole("alert")).toBeVisible();
    await details.getByRole("button", { name: "Refresh removal list" }).click();

    const agentTask = confirmation.getByRole("switch", {
      name: "Also delete the agent task",
    });

    await expect(agentTask).toBeDisabled();
    await expect(agentTask).not.toBeChecked();

    await expect(confirmation).toContainText(
      "The session location could not be verified.",
    );

    await expect(
      details.getByRole("list", { name: "Will remain" }),
    ).toContainText("Provider session");

    const remove = confirmation.getByRole("button", {
      name: "Delete task",
      exact: true,
    });

    await expect(remove).toBeEnabled();
    const title = "Renamed after removal review";

    const call = consoleTools(page, consoleService.origin);
    await call("app_rename_task", { task_id: taskId, title });
    await remove.click();

    await expect(confirmation.getByRole("alert")).toContainText(
      "Deletion details changed",
    );

    // A stale confirmation reloads the changed targets for a fresh decision.
    await expect(details).toContainText(title);
    await remove.click();

    await expect(confirmation).toHaveCount(0);

    await expect(
      tasks(page).getByRole("button", { name: new RegExp(title) }),
    ).toHaveCount(0);
  });

  test("bulk delete a project's archived tasks, except one restored elsewhere", async ({
    consolePage: page,
    consoleService,
    repository,
  }) => {
    // Only the first task gets a worktree, so only it expands to resources.
    for (const [title, worktree] of [
      ["First archived task", true],
      ["Second archived task", false],
      ["Restored task", false],
    ] as const) {
      await openAdvancedTask(page, title);

      if (worktree) await selectWorktree(page);

      await page
        .getByRole("button", { name: "Start task", exact: true })
        .click();

      await expect(
        page.getByRole("region", { name: "Chat history" }),
      ).toContainText("Fixture session turn: 1.");

      await page.getByRole("button", { name: "Task actions" }).click();

      await page
        .getByRole("menuitem", { name: "Archive", exact: true })
        .click();
    }

    await openManageProjects(page);
    const project = page.getByRole("listitem").filter({ hasText: repository });
    await project.getByRole("button", { name: /View archived tasks/ }).click();
    const archived = page.getByRole("list", { name: "Archived tasks" });
    await expect(archived.getByRole("listitem")).toHaveCount(3);

    // With nothing selected, the actions cover every archived task.
    await page.getByRole("button", { name: "Delete all", exact: true }).click();
    const confirm = page.getByRole("group", { name: "Confirm deletion" });
    const remove = confirm.getByRole("button", { name: /^Delete/ });
    await expect(remove).toBeEnabled();

    // A task restored during the review stops the whole deletion.
    const call = consoleTools(page, consoleService.origin);

    const restored = await requiredAttribute(
      archived.getByRole("listitem").filter({ hasText: "Restored task" }),
      "data-task",
    );

    await call("set_tasks_archived", { task_ids: [restored], archived: false });

    await remove.click();
    await expect(archived.getByRole("listitem")).toHaveCount(2);

    await expect(
      confirm.getByRole("switch", { name: "Also delete the agent tasks" }),
    ).toBeDisabled();

    await expect(confirm).toContainText(
      "The session location could not be verified.",
    );

    const details = confirm.getByRole("region", {
      name: "Removal details",
    });

    const retained = details.getByRole("list", { name: "Will remain" });

    await expect(retained.getByText(repository, { exact: true })).toHaveCount(
      1,
    );

    await expect(retained).toContainText("Provider sessions (2)");

    const removed = details.getByRole("list", {
      name: "Will be removed",
      exact: true,
    });

    await expect(removed.getByRole("listitem")).toHaveText([
      "2 tasks",
      "1 worktree",
      "1 branch",
    ]);

    const target = details.getByRole("button", {
      name: /^First archived task /,
    });

    const taskResources = details.getByRole("list", {
      name: "Resources to remove for First archived task",
    });

    await expect(taskResources).toHaveCount(0);
    await target.press("Enter");

    await expect(taskResources).toContainText(
      "Worktree folder and all contents",
    );

    await target.press("Enter");
    await expect(taskResources).toHaveCount(0);
    await expect(target.locator("code")).toBeVisible();

    const plainTask = details
      .getByRole("list", { name: "Selected task resources" })
      .getByRole("listitem")
      .filter({ hasText: "Second archived task" });

    await expect(plainTask).toBeVisible();
    await expect(plainTask.getByRole("button")).toHaveCount(0);

    // The reason stays after the list and the review reload.
    await expect(page.getByRole("alert")).toContainText("no longer archived");
    await remove.click();

    const empty = page.getByText(
      "Tasks you archive in this project and its worktrees appear here.",
      { exact: true },
    );

    await expect(empty).toBeVisible();

    await page.reload();
    await project.getByRole("button", { name: /View archived tasks/ }).click();
    await expect(empty).toBeVisible();
    await call("get_task", { task_id: restored });
  });
});

test.describe("when the agent session cannot be deleted", () => {
  test.use({ fixtureProvider: { deleteSessionError: true } });

  test("the task stays for retry and can still be deleted locally", async ({
    consolePage: page,
  }) => {
    await startTaskWithReply(page, "Keep after a failed session deletion");

    const unsent = "Keep this until deletion succeeds";

    await page
      .getByRole("textbox", { name: "Message", exact: true })
      .fill(unsent);

    const hasDraft = () =>
      page.evaluate(
        (text) => Object.values(localStorage).includes(text),
        unsent,
      );

    await expect.poll(hasDraft).toBe(true);
    const confirmation = await openDeleteTask(page);

    const agentTask = confirmation.getByRole("switch", {
      name: "Also delete the agent task",
    });

    const remove = confirmation.getByRole("button", {
      name: "Delete task",
      exact: true,
    });

    await agentTask.check();
    await page.setViewportSize({ width: 360, height: 650 });

    await remove.click();

    const alert = confirmation.getByRole("alert");
    await expect(alert).toContainText("session deletion failed");

    await expectUnobscured(alert);

    await expect(agentTask).toBeChecked();

    await expect(remove).toBeEnabled();

    // The local task stays, so deletion can be retried.
    await page.setViewportSize({ width: 1280, height: 720 });

    await confirmation
      .getByRole("button", { name: "Cancel", exact: true })
      .click();

    const row = tasks(page).getByRole("button", {
      name: /Keep after a failed session deletion/,
    });

    await expect(row).toBeVisible();
    await page.reload();
    await expect(row).toBeVisible();

    expect(await hasDraft()).toBe(true);

    // Without the agent session, deletion succeeds.
    await openDeleteTask(page);
    await expect(agentTask).not.toBeChecked();

    await remove.click();

    await expect(confirmation).toHaveCount(0);
    await expect(row).toHaveCount(0);
    expect(await hasDraft()).toBe(false);
  });
});
