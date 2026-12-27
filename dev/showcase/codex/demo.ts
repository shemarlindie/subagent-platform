// Codex opens the panel to brainstorm with Claude.
import type { Page } from "@playwright/test";

import { layoutZoom, type Demo, type Stage } from "../stage.ts";
import type { Scene, ShowcaseWindow } from "./codex-window.tsx";
import { ANSWER, PROMPT, STEP } from "./story.ts";

const STREAM_MS = 850;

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
    durationMs: 34_000,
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
    await stage.caption(caption);

    await stage.stream(STREAM_MS, (streamed) =>
      show({ moment: { step, streamed } }),
    );

    await show({ moment: { step } });
  };

  await stage.caption("Ask Codex to brainstorm with Claude");
  await stage.hold(400);
  await stage.type(PROMPT, (draft) => show({ draft }));
  await stage.hold(750);
  await show({ draft: undefined, items: 1, working: "Thinking" });
  await stage.hold(900);
  await stage.caption("Codex suggests guest projects");
  await show({ items: 2 });
  await stage.hold(1150);
  await show({ items: 3, working: "Waiting for Claude" });
  await stage.hold(350);
  await show({ items: 4 });
  await stage.hold(400);
  await show({ panel: "inline" });
  await stage.hold(1100);
  await stage.still("1-inline");

  await stage.caption("Open the panel to follow along");

  await stage.click(
    inlinePanel(page).getByRole("button", { name: "Open panel" }),
  );

  await stage.rest();
  await stage.hold(1500);
  await stage.still("2-idea");
  await stage.caption("Claude asks what happens when the tab closes");

  await show({
    moment: { step: STEP.question },
    working: "Reading Claude's question",
  });

  await sidePanel(page).getByText(ANSWER, { exact: true }).waitFor();
  await stage.hold(4000);
  await stage.still("3-question");

  await stage.caption("Codex answers Claude's question");
  await show({ items: 5, working: "Thinking" });
  await stage.hold(450);
  await show({ items: 6 });
  await stage.hold(2700);

  await show({
    items: 7,
    working: "Waiting for Claude",
    moment: { step: STEP.answered },
  });

  await stage.hold(1400);
  await stage.still("4-answer");

  await reply(STEP.sharing, "Claude suggests signup for sharing");
  await stage.hold(2350);
  await stage.still("5-sharing");
  await stage.caption("Codex asks about switching devices");
  await show({ items: 8, working: "Thinking" });
  await stage.hold(500);

  await show({
    items: 9,
    working: "Waiting for Claude",
    moment: { step: STEP.followUp },
  });

  await stage.hold(2800);
  await stage.still("6-follow-up");

  await reply(STEP.sync, "Claude suggests how to sync safely");
  await stage.hold(3700);
  await stage.still("7-sync");
  await show({ items: 10, working: "Thinking" });
  await stage.hold(600);
  await stage.caption("Codex pulls their ideas together");
  await show({ items: 11 });
  await stage.still("8-final");
}
