import { execFileSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import {
  test as base,
  expect,
  type Locator,
  type Page,
} from "@playwright/test";

import {
  FixtureProvider,
  type FixtureProviderOptions,
} from "../../dev/service/fixture-provider.ts";
import type { Provider } from "../../src/core/service/features/providers/types.ts";
import { commitEmpty } from "../support/git.ts";
import { CONSOLE_TOKEN, startConsoleService } from "./server.ts";

type ConsoleFixtures = {
  /** Fixture worker options, set per suite with `test.use`. */
  fixtureProvider: FixtureProviderOptions;
  consoleWorker: Provider;
  /** The in-process service, which a test can disconnect. */
  inProcessService: Awaited<ReturnType<typeof startConsoleService>>;
  /** The service the console uses, in process unless a suite overrides it. */
  consoleService: { origin: string; directory: string };
  repository: string;
  consolePage: Page;
};

/** Creates a Git repository with one commit, so tasks can use worktrees. */
export async function createRepository(repository: string) {
  await mkdir(repository);
  execFileSync("git", ["init", "-q", repository]);

  commitEmpty(repository);
}

/** Call the console's project and task tools with the browser's login. */
export function consoleTools(page: Page, origin: string) {
  const headers = { Origin: origin, "X-Subagent-Platform": "1" };

  return async (tool: string, data: Record<string, unknown>) => {
    const response = await page.request.post("/api/tools/" + tool, {
      headers,
      data,
    });

    await expect(response).toBeOK();

    return (await response.json()).result;
  };
}

/** Return the function that fails the next archive request once the optimistic UI is ready. */
export async function holdArchiveFailure(page: Page) {
  const release = Promise.withResolvers<void>();

  await page.route(
    "**/api/tools/app_set_tasks_archived",
    async (route) => {
      await release.promise;

      await route.fulfill({
        status: 500,
        json: { error: "Archive unavailable." },
      });
    },
    { times: 1 },
  );

  return release.resolve;
}

/** An attribute the element must have. */
export async function requiredAttribute(locator: Locator, name: string) {
  const value = await locator.getAttribute(name);
  if (value === null) throw new Error(`The element has no ${name} attribute`);

  return value;
}

/** A sticky control may cover an element that is entirely in the viewport. */
export async function expectUnobscured(locator: Locator) {
  await expect
    .poll(() =>
      locator.evaluate((element) => {
        const { x, width, top, bottom } = element.getBoundingClientRect();

        return [top + 1, bottom - 1].every((y) =>
          element.contains(document.elementFromPoint(x + width / 2, y)),
        );
      }),
    )
    .toBe(true);
}

/** The bounding box of an element that must be visible. */
export async function visibleBox(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("The element is not visible");

  return box;
}

/** Wait for a mounted element's own motion, including a Base UI opening transition. */
export async function waitForMotionToFinish(locator: Locator) {
  await expect
    .poll(() =>
      locator.evaluate(
        (element) =>
          !element.hasAttribute("data-starting-style") &&
          element
            .getAnimations()
            .every((animation) => animation.playState === "finished"),
      ),
    )
    .toBe(true);
}

export const test = base.extend<ConsoleFixtures>({
  fixtureProvider: [{ turnDelayMs: 0, replyPaceMs: 0 }, { option: true }],
  consoleWorker: async ({ fixtureProvider }, use) => {
    await use(new FixtureProvider(fixtureProvider));
  },
  inProcessService: async ({ consoleWorker }, use) => {
    const service = await startConsoleService(consoleWorker);

    try {
      await use(service);
    } finally {
      await service.close();
    }
  },
  consoleService: async ({ inProcessService }, use) => {
    await use(inProcessService);
  },
  baseURL: async ({ consoleService }, use) => {
    await use(consoleService.origin);
  },
  repository: async ({ consoleService }, use) => {
    const repository = join(consoleService.directory, "repository");
    await createRepository(repository);
    await use(repository);
  },
  consolePage: async ({ page, repository, consoleService }, use) => {
    // Login and registration have their own browser test. Other flows prepare
    // them through the same public endpoints, without bypassing service policy.
    const login = await page.request.post("/api/login", {
      data: { token: CONSOLE_TOKEN },
      headers: { Origin: consoleService.origin },
    });

    await expect(login).toBeOK();

    const call = consoleTools(page, consoleService.origin);
    await call("app_register_project", { repository });
    await page.goto(`/?${new URLSearchParams({ dw_project: repository })}`);

    await expect(
      page.getByRole("combobox", { name: "Project scope", exact: true }),
    ).toContainText("repository");

    await use(page);
  },
});

export { expect } from "@playwright/test";
