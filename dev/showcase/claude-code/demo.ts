// Claude asks Codex for a review and follows up on the risk of data loss.
import type { Page } from "@playwright/test";

import { desktop, replayFrame } from "../../claude-code/capture/desktop.ts";
import { drawing } from "../../claude-code/capture/drawing.ts";
import { withSession } from "../../claude-code/capture/session.ts";
import { layoutZoom, type Demo, type Stage } from "../stage.ts";
import { STORY_REPOSITORY, type Moment } from "../story.ts";
import { Chat } from "./chat.ts";
import { QUESTION, STEP, storyTask } from "./story.ts";

const PROMPT = "Have Codex review my uncommitted changes.";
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
        durationMs: 31_000,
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
  await stage.caption("Ask Claude for a Codex review");
  await stage.hold(400);
  await stage.type(PROMPT, (text) => chat.draft(text));
  await stage.hold(750);
  await chat.draft("");
  await chat.add("user", PROMPT);
  await chat.working(true);
  await stage.hold(850);

  await chat.add("text", "I'll ask Codex to review the guest project changes.");

  await stage.hold(1050);
  await chat.add("tool", "Started a task with Codex");
  await chat.addTaskCard(storyTask.id, conversation);
  await chat.showPreview();
  await stage.hold(1500);
  await stage.still("1-review");

  await stage.caption("Open the task to follow along");
  await stage.click(view.locator('.chat-slot [data-press-key="open-task"]'));
  await chat.openPane();
  await stage.rest();
  await stage.hold(1600);
  await stage.still("2-task");

  await stage.caption("Codex checks how signup handles guest drafts");
  move({ step: STEP.tracing });
  await stage.hold(1500);
  move({ step: STEP.checking });
  await view.getByText("3 of 3").waitFor();
  await stage.hold(1500);
  await stage.still("3-recovery");

  await stage.caption("Codex spots a risk of data loss");

  await stage.stream(STREAM_MS, (streamed) =>
    move({ step: STEP.finding, streamed }),
  );

  move({ step: STEP.finding });
  await view.getByText("signup.ts:42 deletes").waitFor();
  await stage.hold(3400);
  await stage.still("4-finding");

  await stage.caption("Claude asks about failed uploads");
  await stage.click(view.locator('[data-press-key="conversation"]'));
  await stage.rest();
  await view.locator('[data-press-key="conversation-back"]').waitFor();
  await stage.hold(500);
  await chat.add("tool", "Asked Codex: " + QUESTION);
  move({ step: STEP.followUp });
  await stage.hold(2000);
  await stage.still("5-follow-up");

  await stage.caption("Codex suggests a safer order");
  await stage.stream(1600, (streamed) => move({ step: STEP.advice, streamed }));

  move({ step: STEP.advice });
  await view.locator("p").filter({ hasText: "The project is lost" }).waitFor();
  await stage.hold(3800);
  await stage.still("6-advice");

  await stage.caption("Claude offers to fix it");
  await chat.working(false);

  await chat.add(
    "text",
    "If the upload fails, the draft is lost. Want me to fix it and add a test?",
  );

  await stage.still("7-final");
}
