import { expect } from "@playwright/test";

import {
  devServer,
  withBrowser,
} from "../../dev/panel/capture/capture-browser.ts";
import { fixtureClockPlugin } from "../../dev/panel/capture/comparison-sources.ts";
import { waitForPanel } from "../../dev/panel/capture/panel-video.ts";

/** Verify both directions of scrolling through the hosted Desktop renderer. */
export async function checkConversationScroll(bundle: string) {
  // Start halfway through a reply longer than the pane, then let it finish.
  const clock = fixtureClockPlugin(
    { startMs: 23_000, speed: 4 },
    6_000,
    ".",
    Date.now(),
    bundle,
  );

  const server = await devServer("/", [clock]);

  await withBrowser(server, async (browser) => {
    const page = await browser.newPage();
    const frame = page.locator(".frame iframe");
    const panel = frame.contentFrame();

    // The first launch may download the pinned Desktop renderer.
    page.setDefaultTimeout(120_000);

    await page.goto(
      server.origin +
        "/?surface=claude-code&dw_task=preview-live-conversation&dw_tab=chat",
    );

    await waitForPanel(page, panel);

    const task = panel.locator('[data-press-key="conversation-back"]');
    const latest = panel.locator('[data-press-key="show-latest"]');
    await expect(task).toBeInViewport();

    await frame.hover();
    await page.mouse.wheel(0, -300);
    await expect(latest).toBeAttached();
    await expect(task).not.toBeInViewport();

    await page.mouse.wheel(0, 3000);
    await expect(latest).not.toBeAttached();
    clock.api.start();
    await expect(panel.getByText("Run the cycle again?")).toBeInViewport();
    await expect(task).toBeInViewport();
  });
}
