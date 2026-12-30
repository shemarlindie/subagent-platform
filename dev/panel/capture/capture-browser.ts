import { resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";

import { chromium, type Browser, type Page } from "@playwright/test";
import { createServer, type PluginOption } from "vite";

import { redactText } from "../../../src/core/service/platform/logging/redaction.ts";
import {
  DEV_HOST,
  DEV_HOST_CHECKOUT_HEADER,
  devHostCheckout,
} from "../dev-host.ts";
import { withCleanup } from "./capture-cleanup.ts";

export type CaptureServer = { origin: string; close?: () => Promise<void> };

export type CaptureSide = { label: string; errors: string[] };

/** Keep React's warning arguments and component names on later lines. */
export function watchConsoleErrors(
  page: Page,
  report: (message: string) => void,
) {
  page.on("console", (message) => {
    if (message.type() === "error") {
      report(redactText(stripVTControlCharacters(message.text())));
    }
  });
}

/** Keep the first nonempty line without the browser stack or bearer credentials. */
export function browserErrorMessage(message: string) {
  const text = stripVTControlCharacters(message).trimStart();
  const [line = ""] = text.split(/[\r\n]/, 1);

  return redactText(line.trimEnd()).slice(0, 300) || "No error message";
}

/** Log each message once per side, even if a later failure prevents a report. */
export function watchPageErrors(page: Page, { label, errors }: CaptureSide) {
  page.on("pageerror", (error) => {
    const message = browserErrorMessage(error.message);
    if (errors.includes(message)) return;

    errors.push(message);
    console.error(`Page error (${label}): ${message}`);
  });
}

/** Fail after saving the captures so both revisions can be inspected. */
export function checkPageErrors(sides: CaptureSide[]) {
  const failures = sides
    .filter((side) => side.errors.length)
    .map((side) => side.label);

  if (failures.length) {
    throw new Error("Uncaught page error in " + failures.join(", "));
  }
}

/**
 * Reuses this checkout's dev host, or starts one on a free port. Extra
 * `plugins` always start a new one. `root` serves another checkout.
 */
export async function devServer(
  path: string,
  plugins: PluginOption[] = [],
  root = ".",
): Promise<CaptureServer> {
  const origin = `http://${DEV_HOST.host}:${DEV_HOST.port}`;
  const checkout = devHostCheckout(resolve(root));

  const reusable =
    plugins.length === 0 &&
    (await fetch(`${origin}${path}`, {
      method: "HEAD",
      redirect: "error",
      signal: AbortSignal.timeout(2000),
    }).then(
      (response) =>
        response.ok &&
        response.headers.get(DEV_HOST_CHECKOUT_HEADER) === checkout,
      () => false,
    ));

  if (reusable) return { origin };

  const server = await createServer({
    configFile: resolve(root, "vite.config.ts"),
    // Vite resolves the config's relative root against the working directory.
    root: resolve(root, "dev/panel/host"),
    // Linked checkouts share node_modules. A different root or comparison
    // plugin makes Vite clear its cache, including files still being served.
    cacheDir: resolve(
      root,
      ".subagent-platform",
      plugins.length ? "vite-comparison" : "vite",
    ),
    // Playwright reports page errors. Vite would print another copy with the raw stack.
    server: { port: 0, forwardConsole: false },
    plugins,
  });

  try {
    await server.listen();
    const address = server.httpServer?.address();

    if (!address || typeof address === "string") {
      throw new Error("The panel dev host has no TCP address");
    }

    return {
      origin: `http://${DEV_HOST.host}:${address.port}`,
      close: () => server.close(),
    };
  } catch (error) {
    await server.close().catch(() => {
      // Preserve the server startup error.
    });

    throw error;
  }
}

/** Runs `capture` with a browser, then closes the browser and any owned dev server. */
export async function withBrowser<T>(
  server: CaptureServer | undefined,
  capture: (browser: Browser) => Promise<T>,
  { reducedMotion = false } = {},
) {
  return withCleanup(
    async () => {
      // Metal GPU rendering on macOS. Headless Chromium otherwise renders on
      // the CPU, which drops frames at 2x.
      const browser = await chromium.launch({
        args: [
          "--use-angle=metal",
          "--ignore-gpu-blocklist",
          "--enable-gpu",
          // SVG images inherit the browser preference, even with page emulation.
          ...(reducedMotion ? ["--force-prefers-reduced-motion"] : []),
        ],
      });

      return withCleanup(
        () => capture(browser),
        () => browser.close(),
      );
    },
    async () => {
      await server?.close?.();
    },
  );
}
