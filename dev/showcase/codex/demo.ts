// The Codex demo. Codex asks Claude for a review, then for one more check, and
// fixes what Claude finds.
import type { Page } from "@playwright/test";

import { layoutZoom, type Demo, type Stage } from "../stage.ts";
import type { Scene, ShowcaseWindow } from "./codex-window.tsx";
import { PROMPT, STEP } from "./story.ts";

const STREAM_MS = 500;

/** Opens the demo on a dev server page, ready to play. */
export async function openCodexDemo(
  page: Page,
  origin: string,
  theme: string,
): Promise<Demo> {
  await page.goto(`${origin}/showcase.html?theme=${theme}`);

  await page.evaluate((zoom) => {
    document.documentElement.style.zoom = String(zoom);
  }, layoutZoom(page));

  await sidePanel(page).getByText("Parent agent").first().waitFor({
    state: "attached",
  });

  return {
    app: "Codex",
    captions: 8,
    page,
    backdrop: page.locator(".codex-thread"),
    play: (stage) => play(page, stage),
  };
}

const inlinePanel = (page: Page) => page.frameLocator(".codex-embed iframe");
const sidePanel = (page: Page) => page.frameLocator(".side-pane iframe");

async function play(page: Page, stage: Stage) {
  const show = (scene: Partial<Scene>) =>
    page.evaluate((scene) => {
      (window as ShowcaseWindow).showScene?.(scene);
    }, scene);

  /** Shows a reply, and the caption with it. */
  const reply = async (step: number, caption: string) => {
    await stage.stream(STREAM_MS, (streamed) =>
      show({ moment: { step, streamed } }),
    );

    await stage.caption(caption);
    await show({ moment: { step } });
    await stage.hold(2900);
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
  await show({ items: 4 });
  await stage.hold(600);
  await show({ panel: "inline" });
  await stage.hold(1100);
  await stage.still("1-inline");

  await stage.caption("Open the panel to follow along");

  await stage.click(
    inlinePanel(page).getByRole("button", { name: "Open panel" }),
  );

  await stage.rest();
  await stage.hold(1000);
  await stage.caption("Claude works through its plan");
  await stage.hold(600);
  await stage.still("2-plan");
  await show({ moment: { step: STEP.checking } });
  await stage.hold(1000);
  await show({ moment: { step: STEP.testing } });
  await stage.hold(1100);
  await stage.still("3-testing");
  await reply(STEP.reviewed, "Claude replies with its review");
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

  await stage.hold(1500);
  await stage.still("5-following");
  await reply(STEP.done, "Claude finds the same bug elsewhere");

  await stage.caption("Codex fixes it too");
  await show({ items: 8, working: "Thinking" });
  await stage.hold(600);
  await show({ items: 9 });
  await stage.hold(600);
  await show({ items: 10 });
  await stage.hold(700);
  await show({ items: 11 });
  await stage.hold(2900);
  await stage.still("6-final");
}
