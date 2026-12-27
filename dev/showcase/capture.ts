// Records the README demos as a GIF and an MP4 per app and theme, or checks a
// change with a small MP4 or stills of the main moments:
// npm run showcase:capture [-- --app codex --theme dark --music track.mp3 --preview --stills]
import { execFile } from "node:child_process";
import { cp, mkdir, rename } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs, promisify } from "node:util";

import {
  checkPageErrors,
  devServer,
  watchPageErrors,
  withBrowser,
  type CaptureSide,
} from "../panel/capture/capture-browser.ts";
import { withCleanup, withTempDir } from "../panel/capture/capture-cleanup.ts";
import type { Size } from "../panel/capture/panel-layout.ts";
import { concatInput, encodePanelMp4 } from "../panel/capture/panel-mp4.ts";
import { capturePngFrames } from "../panel/capture/screencast.ts";
import { withClaudeCodeDemo } from "./claude-code/demo.ts";
import { openCodexDemo } from "./codex/demo.ts";
import { Stage, type Demo } from "./stage.ts";

const APPS = ["claude-code", "codex"];
const THEMES = ["dark", "light"];
const SMALL = { width: 1440, height: 960 };
const LARGE = { width: 3240, height: 2160 };

type Target = { app: string; theme: string };

type Recording = { size: Size; file: string };

const run = promisify(execFile);

const { values } = parseArgs({
  options: {
    app: { type: "string" },
    theme: { type: "string" },
    out: { type: "string", default: "showcase-captures" },
    music: { type: "string" },
    preview: { type: "boolean", default: false },
    stills: { type: "boolean", default: false },
  },
});

function chosen(name: "app" | "theme", all: string[]) {
  const value = values[name];
  if (value === undefined) return all;

  if (!all.includes(value)) {
    throw new Error(`--${name} must be ${all.join(" or ")}`);
  }

  return [value];
}

/** What each recording saves, after the app and theme in its name. */
const recordings: Recording[] = values.preview
  ? [{ size: SMALL, file: "preview.mp4" }]
  : [
      { size: SMALL, file: "gif" },
      { size: LARGE, file: "mp4" },
    ];

const apps = chosen("app", APPS);
const themes = chosen("theme", THEMES);

const outputName = ({ app, theme }: Target) =>
  join(values.out, `${app}-${theme}`);

const server = apps.includes("codex")
  ? await devServer("/showcase.html")
  : undefined;

/** Opens an app's demo at its first frame, then runs `record`. */
async function withDemo(
  { app, theme }: Target,
  size: Size,
  record: (demo: Demo) => Promise<void>,
) {
  const side: CaptureSide = { label: `${app} ${theme}`, errors: [] };

  // Each demo gets a browser, since a browser traces one recording at a time.
  await withBrowser(undefined, async (browser) => {
    // Chromium's screencast uses CSS pixels, whatever the device scale, so the
    // page opens at the export size and the demo zooms its layout to fit.
    const page = await browser.newPage({ viewport: size });
    watchPageErrors(page, side);
    page.setDefaultTimeout(10_000);

    if (server && app === "codex") {
      await record(await openCodexDemo(page, server.origin, theme));
    } else {
      await withClaudeCodeDemo(page, theme, side.errors, record);
    }
  });

  checkPageErrors([side]);
}

/** Build the sheet from this run only, even when the output folder has older stills. */
async function saveStills(target: Target, dir: string) {
  const name = outputName(target);

  await withDemo(target, LARGE, async (demo) => {
    const stage = new Stage(demo, dir);
    await stage.prepare(target.theme);
    await stage.play();
  });

  await run("ffmpeg", [
    ...["-y", "-v", "error", "-pattern_type", "glob"],
    ...["-i", join(dir, "*.png"), "-frames:v", "1"],
    ...["-vf", "scale=960:-1,tile=3x3:padding=8:color=gray"],
    `${name}.png`,
  ]);

  await cp(dir, name, { recursive: true });
  console.log(`${name}.png`);
}

async function recordFrames(
  target: Target,
  { size }: Recording,
  frames: string,
) {
  await withDemo(target, size, async (demo) => {
    const stage = new Stage(demo);
    await stage.prepare(target.theme);

    const check = await capturePngFrames(
      demo.page,
      frames,
      () => stage.play(),
      size,
    );

    console.log(`${outputName(target)} at ${size.width} px: ${check}`);
  });
}

async function encodeGif(frames: string, file: string) {
  // The palette comes from the frames, and no dithering keeps text crisp.
  // GIF delays are whole hundredths of a second, so 33⅓ fps keeps even timing.
  await run("ffmpeg", [
    ...["-y", "-v", "error", ...concatInput(frames)],
    "-filter_complex",
    "fps=100/3,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle",
    file,
  ]);

  await run("gifsicle", ["-O3", "--batch", file]);
}

/** Mixes music in quietly, cut to the video's length with a short fade out. */
async function addMusic(video: string, music: string) {
  const { stdout } = await run("ffprobe", [
    ...["-v", "error", "-show_entries", "format=duration"],
    ...["-of", "csv=p=0", video],
  ]);

  const length = Number(stdout);
  const mixed = `${video}.mixed.mp4`;

  await run("ffmpeg", [
    ...["-y", "-v", "error", "-i", video, "-i", music],
    "-filter_complex",
    `[1:a]atrim=0:${length},asetpts=PTS-STARTPTS,volume=0.35,afade=t=out:st=${length - 1}:d=1[a]`,
    ...["-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac"],
    ...["-b:a", "128k", "-movflags", "+faststart", mixed],
  ]);

  await rename(mixed, video);
}

async function encode(
  target: Target,
  { size, file }: Recording,
  frames: string,
) {
  const path = `${outputName(target)}.${file}`;
  if (file === "gif") return encodeGif(frames, path);

  await encodePanelMp4(frames, path, { x: 0, y: 0, ...size });
  if (values.music) await addMusic(path, values.music);
}

async function captureApp(target: Target) {
  if (values.stills) {
    return withTempDir("showcase-", (dir) => saveStills(target, dir));
  }

  for (const recording of recordings) {
    await withTempDir("showcase-", async (frames) => {
      await recordFrames(target, recording, frames);
      await encode(target, recording, frames);
    });
  }
}

async function capture() {
  await mkdir(values.out, { recursive: true });

  for (const theme of themes) {
    const targets = apps.map((app) => ({ app, theme }));

    // Give each final recording the full frame budget.
    if (!values.preview && !values.stills) {
      for (const target of targets) await captureApp(target);
      continue;
    }

    // Let both browsers close before reporting a failed preview.
    const results = await Promise.allSettled(targets.map(captureApp));
    const failed = results.find(({ status }) => status === "rejected");
    if (failed?.status === "rejected") throw failed.reason;
  }
}

await withCleanup(capture, async () => server?.close?.());
