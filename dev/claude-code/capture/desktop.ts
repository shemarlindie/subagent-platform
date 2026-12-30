import type { Frame, Page } from "@playwright/test";

import {
  browserErrorMessage,
  watchConsoleErrors,
} from "../../panel/capture/capture-browser.ts";
import type { Size } from "../../panel/capture/panel-layout.ts";
import { screenshotPanel } from "../../panel/capture/panel-screenshot.ts";
import { waitForPanelAnimations } from "../../panel/capture/panel-video.ts";
import type { Driver } from "../../panel/capture/steps.ts";
import { renderer } from "./renderer.ts";
import type { FixtureCall } from "./session.ts";

/** Notifications the CLI sends independently of a render request. */
export type PaneEvent =
  { type: "invalidate" } | { type: "scroll"; scroll: PaneScroll };

export type PaneScroll = {
  component: string;
  instance_id: string;
  offset: number;
  follow_end?: boolean;
};

export type DesktopWindow = Window & {
  measured: Promise<object>;
  viewport: Size;
  paint: (tree: object, interactive: boolean) => void;
  relay: (method: string, fields: object) => Promise<unknown>;
  notify: (event: PaneEvent) => void;
};

const origin = "https://mod.invalid";
const ZOOMED_PATH = "/zoomed";

/** The frame that holds the replay, which is the page itself unless zoomed. */
export const replayFrame = (page: Page) =>
  page.frame({ url: origin + "/" }) ?? page.mainFrame();

/** Zooming around the replay keeps the pane's own measurements correct. */
const zoomed = (zoom: number) => `<!doctype html>
<style>
  html { zoom: ${zoom}; }
  html, body { height: 100%; margin: 0; overflow: hidden; }
  iframe { display: block; width: 100%; height: 100%; min-height: 0; border: 0; }
</style>
<iframe src="/"></iframe>`;

/**
 * Replay a fixture drawing through the pinned desktop renderer, offline. With
 * `zoom`, the replay runs in a frame that the page enlarges.
 */
export async function desktop(
  page: Page,
  draw: (size: Size) => Promise<object>,
  theme: string,
  interactive: boolean,
  errors: readonly string[],
  zoom?: number,
) {
  const assets = await renderer();

  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();

    if (url.pathname === "/") {
      return route.fulfill({ contentType: "text/html", body: assets.html });
    }

    if (zoom && url.pathname === ZOOMED_PATH) {
      return route.fulfill({ contentType: "text/html", body: zoomed(zoom) });
    }

    const file = assets.file(url.pathname);

    return file ? route.fulfill(file) : route.abort();
  });

  // Code blocks read the browser theme independently of the pane.
  await page.emulateMedia({ colorScheme: theme === "dark" ? "dark" : "light" });
  await page.addInitScript((theme) => Object.assign(window, { theme }), theme);

  // The app logs errors it catches while rendering Markdown and code.
  const logged: string[] = [];
  consoleErrors.set(page, logged);

  watchConsoleErrors(page, (message) => logged.push(message));

  await page.goto(origin + (zoom ? ZOOMED_PATH : ""));

  const view = replayFrame(page);

  // A renderer error can also reject the measurement with the raw page message.
  const grid = errors.length
    ? undefined
    : await view.evaluate<Size | undefined>(
        "window.measured.then(() => window.viewport, () => undefined)",
      );

  if (!grid) {
    throw new Error(
      "Claude Desktop replay failed to load. Inspect the CLI drawing with `npm run panel:capture -- --surface claude-code --tree`.",
    );
  }

  const frame = await draw(grid);

  await paint(view, frame, interactive);

  await view.evaluate(() => document.fonts.ready);

  return { asset: assets.asset, grid };
}

export async function paint(
  view: Page | Frame,
  frame: object,
  interactive: boolean,
) {
  await view.evaluate(
    ({ frame, interactive }) =>
      (window as unknown as DesktopWindow).paint(frame, interactive),
    { frame, interactive },
  );

  await view.waitForFunction(() =>
    document
      .querySelector("[data-plugin-drawn]")
      ?.shadowRoot?.textContent.trim(),
  );
}

const consoleErrors = new WeakMap<Page, string[]>();

/** Markdown and code draw after the tree, once the app renders each leaf. */
async function leavesDrawn(page: Page) {
  const drawn = page.waitForFunction(() => {
    const roots: (Document | ShadowRoot)[] = [document];

    for (const root of roots) {
      for (const element of root.querySelectorAll("*")) {
        if (element.shadowRoot) roots.push(element.shadowRoot);
      }

      for (const slot of root.querySelectorAll("slot[name^=leaf]")) {
        if (!(slot as HTMLSlotElement).assignedNodes().length) return false;
      }
    }

    return true;
  });

  // A leaf stays raw when the app's renderer throws, such as for a missing context.
  await drawn.catch(() => {
    const logged = [...new Set(consoleErrors.get(page))].join(", ");

    throw new Error(
      "Claude Desktop did not render every Markdown or code block." +
        (logged ? ` Console errors: ${logged}` : ""),
    );
  });
}

const CONTROL_KEY = /^[a-zA-Z][\w./-]*$/;

/** Show the selector each control accepts, including keys with punctuation. */
async function controlSelectors(page: Page) {
  const controls = await page
    .locator("[data-press-key],[data-held-field]")
    .evaluateAll((nodes) =>
      nodes.map((node) => ({
        press: node.getAttribute("data-press-key"),
        field: node.getAttribute("data-held-field"),
        label: node.ariaLabel,
      })),
    );

  return controls.map(({ press, field, label }) => {
    const key = press ?? field ?? "";
    const attr = press ? "data-press-key" : "data-held-field";

    const selector = CONTROL_KEY.test(key)
      ? key
      : `[${attr}=${JSON.stringify(key)}]`;

    return label ? `${selector}  ${label}` : selector;
  });
}

/** Target controls by their mod key or a Playwright selector inside the pane. */
export function desktopDriver(page: Page, log: FixtureCall[]): Driver {
  return {
    page,
    panel: page,
    locate: (value) =>
      CONTROL_KEY.test(value)
        ? page.locator(
            `[data-press-key="${value}"],[data-held-field="${value}"]`,
          )
        : page.locator(value),
    controls: () => controlSelectors(page),
    type: async (value) => {
      // Typing before autofocus lands can trigger pane shortcuts.
      await page
        .locator("input:focus,textarea:focus,[contenteditable=true]:focus")
        .first()
        .waitFor();

      await page.keyboard.type(value);
    },
    click: (element) => element.click(),
    hover: (element) => element.hover(),
    waitForAnimations: async () => {
      await waitForPanelAnimations(page.locator("[data-plugin-drawn]"), 1000);
      const error = await page.evaluate("window.captureError");

      if (typeof error === "string") {
        throw new Error(browserErrorMessage(error));
      }
    },
    screenshot: async (out, options) => {
      await leavesDrawn(page);

      return screenshotPanel(page, undefined, 1, out, options);
    },
    log: () => Promise.resolve(log),
  };
}
