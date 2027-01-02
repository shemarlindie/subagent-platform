// Codex brainstorms with Claude on how to reduce shoe returns.
import type { Page } from "@playwright/test";

import { layoutZoom, type Demo, type Stage } from "../stage.ts";
import type { Scene, ShowcaseWindow } from "./codex-window.tsx";
import { GO_AHEAD, PROMPT, STEP } from "./story.ts";

const STREAM_MS = 1150;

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
    durationMs: 49_000,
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

  const reply = async (step: number) => {
    await stage.stream(STREAM_MS, (streamed) =>
      show({ moment: { step, streamed } }),
    );

    await show({ moment: { step } });
  };

  await stage.caption("Too many shoes are coming back");
  await stage.hold(2000);
  await show({ items: 2 });
  await stage.hold(3200);
  await stage.still("1-returns");

  await stage.caption("Brainstorm with Claude");
  await stage.hold(300);
  await stage.type(PROMPT, (draft) => show({ draft }));
  await stage.hold(750);
  await show({ items: 3, draft: undefined, working: "Thinking" });
  await stage.hold(950);
  await show({ items: 4 });
  await stage.hold(1050);
  await show({ items: 5, working: "Waiting for Claude" });
  await stage.hold(400);
  await show({ items: 6 });
  await stage.hold(350);
  await show({ panel: "inline" });
  await stage.hold(1300);
  await stage.still("2-panel");

  await stage.click(
    inlinePanel(page).getByRole("button", { name: "Open panel" }),
  );

  await stage.rest();
  await stage.hold(2850);

  await stage.caption("Claude looks through the returns");
  await reply(STEP.finding);
  await show({ working: "Reading Claude’s findings" });
  await stage.hold(6550);
  await stage.still("3-finding");

  await stage.caption("Codex checks the sales");
  await show({ items: 7, working: "Checking the sales" });
  await stage.hold(1300);
  await show({ items: 8, working: "Thinking" });
  await stage.hold(4550);
  await stage.still("4-sales");

  await stage.caption("A simpler idea");
  await show({ items: 9, working: "Thinking" });
  await stage.hold(4200);
  await stage.still("5-idea");

  await stage.caption("Claude builds on it");

  await show({
    items: 10,
    working: "Waiting for Claude",
    moment: { step: STEP.followUp },
  });

  await stage.hold(2900);
  await stage.still("6-follow-up");
  await reply(STEP.suggestion);
  await show({ working: "Reading Claude’s reply" });
  await stage.hold(4550);
  await show({ items: 11, working: "Thinking" });
  await stage.hold(550);
  await stage.caption("One small change");
  await show({ items: 12 });
  await stage.hold(2900);
  await stage.still("7-plan");

  await stage.caption("You decide what to build");
  await stage.type(GO_AHEAD, (draft) => show({ draft }));
  await stage.hold(400);
  await show({ items: 13, draft: undefined, working: "Thinking" });
  await stage.still("8-go-ahead");
}
