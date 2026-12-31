// Claude adds a cart message, then asks Codex to review it.
import type { Page } from "@playwright/test";

import { desktop, replayFrame } from "../../claude-code/capture/desktop.ts";
import { drawing } from "../../claude-code/capture/drawing.ts";
import { withSession } from "../../claude-code/capture/session.ts";
import { layoutZoom, type Demo, type Stage } from "../stage.ts";
import { STORY_REPOSITORY, type Moment } from "../story.ts";
import { Chat } from "./chat.ts";
import { STEP, storyTask } from "./story.ts";

const PROMPT = "Show shoppers how close they are to free shipping.";
const REVIEW = "Have Codex review it. Work together on any fixes.";
const PUSH = "Perfect. Push it.";
const STREAM_MS = 1050;

/** Prepares the demo in an isolated Claude Code session, then runs `record`. */
export async function withClaudeCodeDemo(
  page: Page,
  theme: string,
  errors: readonly string[],
  record: (demo: Demo) => Promise<void>,
) {
  let moment: Moment = { step: STEP.reading };
  let conversation = "";
  const failures: string[] = [];

  await withSession(
    theme,
    undefined,
    async (session) => {
      await desktop(
        page,
        (size) => drawing(session, "desktop", size, [], () => {}, page),
        theme,
        true,
        errors,
        layoutZoom(page),
      );

      const view = replayFrame(page);
      const chat = new Chat(view);
      await chat.mount();
      await view.locator('[data-press-key="conversation"]').waitFor();

      return record({
        app: "Claude Code",
        durationMs: 51_900,
        page,
        backdrop: view.locator("body"),
        play: (stage) =>
          play(stage, chat, view, {
            conversation,
            move: (next) => {
              moment = next;
            },
          }),
      });
    },
    {
      host: { addedProjects: [STORY_REPOSITORY] },
      task: storyTask.id,
      story: true,
    },
    {
      time: () => moment,
      onCall: ({ name, args, error }) => {
        if (typeof args.conversation_id === "string") {
          conversation = args.conversation_id;
        }

        if (error) failures.push(`${name}: ${error}`);
      },
    },
  );

  if (failures.length) throw new Error(failures.join("\n"));
}

async function play(
  stage: Stage,
  chat: Chat,
  view: ReturnType<typeof replayFrame>,
  {
    conversation,
    move,
  }: { conversation: string; move: (moment: Moment) => void },
) {
  const send = async (message: string) => {
    await stage.type(message, (text) => chat.draft(text));
    await stage.hold(750);
    await chat.draft("");
    await chat.add("user", message);
  };

  await stage.caption("Free shipping on orders of $50 or more");
  await stage.hold(400);
  await send(PROMPT);
  await chat.working(true);
  await stage.hold(1400);
  await chat.working(false);

  await chat.add(
    "text",
    "The message updates as you shop. At $50 it switches to “Free shipping.”",
  );

  await stage.hold(3650);
  await stage.still("1-cart");
  await stage.caption("Ask Codex for a review");
  await stage.hold(350);
  await send(REVIEW);
  await chat.working(true);
  await stage.hold(1200);
  await chat.add("tool", "Started a task with Codex");
  await chat.addTaskCard(storyTask.id, conversation);
  await chat.showPreview();
  await stage.hold(1900);
  await stage.still("2-review");

  await stage.caption("Follow the review in Claude Code");
  await stage.click(view.locator('.chat-slot [data-press-key="open-task"]'));
  await chat.openPane();
  await stage.rest();
  await stage.hold(1900);
  move({ step: STEP.tracing });
  await stage.hold(1350);
  move({ step: STEP.checking });
  await view.getByText("3 of 3").waitFor();
  await stage.hold(1700);
  await stage.still("3-plan");

  await stage.caption("Codex spots a mismatch at checkout");

  await stage.stream(1300, (streamed) =>
    move({ step: STEP.finding, streamed }),
  );

  move({ step: STEP.finding });
  await view.getByText("A coupon drops").first().waitFor();
  await stage.hold(5350);
  await stage.still("4-finding");
  await stage.click(view.locator('[data-press-key="conversation"]'));
  await stage.rest();
  await view.locator('[data-press-key="conversation-back"]').waitFor();
  await stage.hold(1850);
  await stage.caption("Claude tries the coupon");

  await chat.add(
    "text",
    "Codex caught a mismatch. I tried the coupon and found the cart was ignoring discounts.",
  );

  await stage.hold(4100);
  await stage.still("5-coupon");
  await stage.caption("One total for both screens");

  await chat.add(
    "text",
    "The cart and checkout now use the same discounted total.",
  );

  await stage.hold(3150);
  await stage.caption("Codex takes another look");
  await chat.add("tool", "Asked Codex to review the fix");
  move({ step: STEP.followUp });
  await stage.hold(2750);
  await stage.still("6-follow-up");

  await stage.stream(STREAM_MS, (streamed) =>
    move({ step: STEP.approval, streamed }),
  );

  move({ step: STEP.approval });

  await view
    .locator("p")
    .filter({ hasText: "both screens show" })
    .first()
    .waitFor();

  await stage.hold(4600);
  await chat.working(false);
  await chat.add("text", "I added a test for the coupon. All cart tests pass.");
  await stage.hold(2850);
  await stage.still("7-ready");

  await stage.caption("You decide when to push");
  await send(PUSH);
  await chat.working(true);
  await stage.still("8-push");
}
