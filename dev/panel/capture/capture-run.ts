import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { parseArgs } from "node:util";

import { CLAUDE_CODE, PANEL_THEMES, PANEL_WIDTHS } from "../presets.ts";
import { checkPageErrors, withBrowser } from "./capture-browser.ts";
import { compare } from "./compare.ts";
import {
  checkoutState,
  resolveCommit,
  withRevision,
} from "./comparison-sources.ts";
import type { captureOptions, captureSteps } from "./steps.ts";

type Options = ReturnType<
  typeof parseArgs<{ options: typeof captureOptions }>
>["values"];

export type CaptureRequest = {
  values: Options;
  host?: Record<string, unknown>;
  steps: ReturnType<typeof captureSteps>;
};

/** Reject typos before a capture silently falls back to the Codex panel. */
export function captureSurface(value?: string | null) {
  const surface = value ?? "codex";

  if (surface !== "codex" && surface !== CLAUDE_CODE) {
    throw new Error("Choose codex or claude-code for the panel surface.");
  }

  return surface;
}

export async function checkOptions({ width, theme, task, size, pad }: Options) {
  if (!Number.isFinite(Number(pad)) || Number(pad) < 0) {
    throw new Error("Use a nonnegative --pad.");
  }

  if (size !== undefined && !/^\d+x\d+$/.test(size)) {
    throw new Error("Use --size WIDTHxHEIGHT.");
  }

  if (width !== undefined && size !== undefined) {
    throw new Error("Choose --width or --size.");
  }

  if (width !== undefined && !PANEL_WIDTHS.includes(width)) {
    throw new Error("Choose a width in pixels: " + PANEL_WIDTHS.join(", "));
  }

  if (theme !== undefined && !Object.hasOwn(PANEL_THEMES, theme)) {
    throw new Error("Choose light or dark.");
  }

  if (task !== undefined) {
    const { previewTasks } = await import("../scenarios/fixtures.ts");

    if (!previewTasks.some((t) => t.id === task)) {
      throw new Error("Unknown task. Run npm run panel:fixtures for IDs.");
    }
  }
}

type Run = {
  scene: string;
  options: Options;
  report: Record<string, unknown>;
};

async function compareFiles(
  before: string,
  after: string,
  tree: boolean,
  out: string,
) {
  const a = await readFile(before);
  const b = await readFile(after);
  const changed = !a.equals(b);
  if (tree || !changed) return { changed };

  const result = await withBrowser(undefined, (browser) =>
    compare(browser, a, b),
  );

  if (result.changed) await writeFile(join(out, "diff.png"), result.diff);

  return { changed: result.changed > 0, pixels: result.changed };
}

/** Compare the final view using one fixture setup and this checkout's dependencies. */
export async function captureRun(
  { scene, options, report }: Run,
  capture: (
    pageErrors: string[],
    file?: string,
    root?: string,
  ) => Promise<void>,
) {
  const working = { label: "working tree", errors: [] as string[] };
  const revision = { label: "base revision", errors: [] as string[] };
  const sides = [working, revision];

  if (
    !options.base &&
    !options.dir &&
    (options.out || options.aria || options.inspect || options.log)
  ) {
    await capture(working.errors);

    return checkPageErrors(sides);
  }

  const dir = options.dir ?? ".subagent-platform/captures";
  const base = options.base && (await resolveCommit(options.base));
  const source = await checkoutState(".");
  await mkdir(dir, { recursive: true });
  const out = await mkdtemp(join(dir, scene + "-"));
  console.log(out);
  const ext = options.tree ? ".json" : ".png";
  const after = join(out, (base ? "after" : scene) + ext);
  const before = join(out, "before" + ext);
  let stage = working.label;

  try {
    await capture(working.errors, after);

    if (base) {
      stage = revision.label;

      await withRevision(base, (root) =>
        capture(revision.errors, before, root),
      );
    }

    // A page error doesn't interrupt the other capture. Name the first affected side.
    if (working.errors.length) stage = working.label;
    checkPageErrors(sides);

    if (base) {
      stage = "comparison";

      const result = await compareFiles(before, after, !!options.tree, out);
      Object.assign(report, result);
      console.log(scene, result.changed ? "changed" : "unchanged");
    }
  } catch (error) {
    const failures = sides.filter((side) => side.errors.length);
    if (failures.length) report.pageErrors = failures;
    report.failedAt = stage;
    report.error = error instanceof Error ? error.message : String(error);
    throw error;
  } finally {
    await writeFile(
      join(out, "report.json"),
      JSON.stringify({ ...report, scene, source, base }, null, 2) + "\n",
    );
  }
}
