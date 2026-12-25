// The Codex demo. Codex asks Claude for a review, then for one more check, and
// fixes what Claude finds.
import { setTimeout as delay } from "node:timers/promises";

import type { Page } from "@playwright/test";

import { LAYOUT, type Demo, type Stage } from "../stage.ts";
import type { Scene, ShowcaseWindow } from "./codex-window.tsx";
import { PROMPT, STEP } from "./story.ts";

const STREAM_MS = 1200;

/** Opens the demo on a dev server page, ready to play. */
export async function openCodexDemo(
  page: Page,
  origin: string,
  theme: string,
): Promise<Demo> {
  await page.goto(`${origin}/showcase.html?theme=${theme}`);

  await page.evaluate(
    (zoom) => {
      document.documentElement.style.zoom = String(zoom);
    },
    (page.viewportSize()?.width ?? LAYOUT.width) / LAYOUT.width,
  );

  await sidePanel(page).getByText("Parent agent").first().waitFor({
    state: "attached",
  });

  return {
    app: "Codex",
    captions: 7,
    page,
    backdrop: page.locator(".codex-thread"),
    play: (stage) => play(page, stage),
  };
}

const sidePanel = (page: Page) => page.frameLocator(".side-pane iframe");

async function play(page: Page, stage: Stage) {
  const show = (scene: Partial<Scene>) =>
    page.evaluate((scene) => {
      (window as ShowcaseWindow).showScene?.(scene);
    }, scene);

  const reply = async (step: number) => {
    for (let streamed = 0.05; streamed < 1; streamed += 0.05) {
      await show({ moment: { step, streamed } });
      await delay(STREAM_MS / 20);
    }

    await show({ moment: { step } });
  };

  await stage.caption("Ask Codex to bring in Claude");
  await stage.hold(400);
  await stage.type(PROMPT, (draft) => show({ draft }));
  await stage.hold(500);
  await show({ draft: undefined, items: 1, working: "Thinking" });
  await stage.hold(800);
  await show({ items: 2 });
  await stage.hold(600);
  await show({ items: 3, working: "Waiting for Claude's review" });
  await stage.caption("Claude starts on the review");
  await stage.hold(500);
  await show({ items: 4, panel: "loading" });
  await stage.hold(600);
  await show({ panel: "inline" });
  await stage.hold(1500);
  await stage.still("1-inline");

  await show({ panel: "side" });
  await stage.caption("Claude works through its plan");
  await stage.hold(1300);
  await stage.still("2-plan");
  await show({ moment: { step: STEP.checking } });
  await stage.hold(1000);
  await show({ moment: { step: STEP.testing } });
  await stage.hold(1100);
  await stage.still("3-testing");
  await stage.caption("Claude replies with its review");
  await reply(STEP.reviewed);
  await stage.hold(1000);
  await stage.still("4-reviewed");

  await stage.caption("Codex asks for one more check");
  await show({ items: 5, working: "Thinking" });
  await stage.hold(700);
  await show({ items: 6 });
  await stage.hold(1300);

  await show({
    items: 7,
    working: "Waiting for Claude's reply",
    moment: { step: STEP.following },
  });

  await stage.hold(1700);
  await stage.still("5-following");
  await stage.caption("Claude finds one more bug");
  await reply(STEP.done);
  await stage.hold(900);

  await stage.caption("Codex fixes the other bug");
  await show({ items: 8, working: "Thinking" });
  await stage.hold(600);
  await show({ items: 9 });
  await stage.hold(600);
  await show({ items: 10 });
  await stage.hold(700);
  await show({ items: 11, done: true });
  await stage.hold(2900);
  await stage.still("6-final");
}
