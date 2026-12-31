// Codex asks Claude to review the checkout changes.
import type { Page } from "@playwright/test";

import { layoutZoom, type Demo, type Stage } from "../stage.ts";
import type { Scene, ShowcaseWindow } from "./codex-window.tsx";
import { PROMPT, PUSH, STEP } from "./story.ts";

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

  await stage.caption("A small change to checkout");
  await stage.hold(2000);
  await show({ items: 2 });
  await stage.hold(3200);
  await stage.still("1-checkout");

  await stage.caption("Bring Claude in for a review");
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

  await stage.caption("Claude reviews the changes");
  await reply(STEP.findings);
  await show({ working: "Reading Claude’s review" });
  await stage.hold(6550);
  await stage.still("3-review");

  await stage.caption("Codex reproduces the double charge");
  await show({ items: 7, working: "Testing in the sandbox" });
  await stage.hold(1300);
  await show({ items: 8, working: "Fixing checkout" });
  await stage.hold(4550);
  await stage.still("4-reproduce");

  await stage.caption("Codex fixes the payment logic");
  await show({ items: 9, working: "Running checkout tests" });
  await stage.hold(4200);
  await stage.still("5-fix");

  await stage.caption("Claude takes another look");

  await show({
    items: 10,
    working: "Waiting for Claude",
    moment: { step: STEP.followUp },
  });

  await stage.hold(2900);
  await stage.still("6-follow-up");
  await reply(STEP.approved);
  await show({ working: "Reading Claude’s reply" });
  await stage.hold(4550);
  await show({ items: 11, working: "Finishing up" });
  await stage.hold(550);
  await show({ items: 12 });
  await stage.hold(2900);
  await stage.still("7-ready");

  await stage.caption("You decide when to push");
  await stage.type(PUSH, (draft) => show({ draft }));
  await stage.hold(400);
  await show({ items: 13, draft: undefined, working: "Thinking" });
  await stage.still("8-push");
}
