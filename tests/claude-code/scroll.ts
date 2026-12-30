import { expect } from "@playwright/test";
import { JSDOM } from "jsdom";

import type { PaneScroll } from "../../dev/claude-code/capture/desktop.ts";
import {
  navigate,
  openPane,
  paneFields,
} from "../../dev/claude-code/capture/drawing.ts";
import type { Session } from "../../dev/claude-code/capture/session.ts";
import {
  devServer,
  withBrowser,
} from "../../dev/panel/capture/capture-browser.ts";
import { fixtureClockPlugin } from "../../dev/panel/capture/comparison-sources.ts";
import { waitForPanel } from "../../dev/panel/capture/panel-video.ts";

/** Run the preview bridge without loading Claude Desktop's renderer module. */
export async function checkConversationScroll(session: Session) {
  const { window } = await JSDOM.fromFile(
    "dev/claude-code/capture/desktop.html",
    {
      runScripts: "dangerously",
    },
  );

  try {
    const size = { width: 60, height: 28 };
    const fields = paneFields(size);
    const { component, instance_id } = fields;
    const engine = window["claude.engineSurface"].EngineSurface;
    let lastScroll: PaneScroll | undefined;

    engine.onUiScrolled((_: string, scroll: PaneScroll) => {
      lastScroll = scroll;
    });

    const expectFollow = () =>
      expect
        .poll(() => lastScroll)
        .toMatchObject({ component, instance_id, follow_end: true });

    const scroll = (offset: number, by: number) =>
      engine.uiScroll("preview", {
        component,
        instance_id,
        offset,
        by,
        body_rows: size.height,
        content_rows: size.height + 10,
        keyed: [],
      });

    const request = await openPane(session, "desktop", size, window.notify);
    window.relay = request;

    const tree = await navigate(request, fields, [
      "conversation",
      { wait: "conversation-back" },
    ]);

    window.paint(tree, true);
    await expectFollow();

    await scroll(2, -8);
    await navigate(request, fields, [{ wait: "show-latest" }]);

    lastScroll = undefined;
    await scroll(10, 8);
    await expectFollow();
  } finally {
    window.close();
  }
}

/** Verify both directions of scrolling through the hosted Desktop renderer. */
export async function checkDesktopScroll(bundle: string) {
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
