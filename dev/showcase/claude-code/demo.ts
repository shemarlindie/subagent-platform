// The Claude Code demo. Claude gives Codex a task, answers its question and
// checks the result. The pane and the preview above the composer are the
// plugin's own, replayed from the story's task.
import type { Page } from "@playwright/test";

import { desktop, replayFrame } from "../../claude-code/capture/desktop.ts";
import { drawing } from "../../claude-code/capture/drawing.ts";
import { withSession } from "../../claude-code/capture/session.ts";
import { layoutZoom, type Demo, type Stage } from "../stage.ts";
import { STORY_REPOSITORY, type Moment } from "../story.ts";
import { Chat } from "./chat.ts";
import { STEP, storyTask } from "./story.ts";

const PROMPT = "Have Codex fix the flaky login test, then check its work.";
const STREAM_MS = 1400;

/** Prepares the demo in an isolated Claude Code session, then runs `record`. */
export async function withClaudeCodeDemo(
  page: Page,
  theme: string,
  errors: readonly string[],
  record: (demo: Demo) => Promise<void>,
) {
  let moment: Moment = { step: STEP.reproducing };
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
        captions: 8,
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
  /** Waits for the pane, which polls, to show a moment. */
  const shown = (text: string) => view.getByText(text).waitFor();

  await stage.caption("Ask Claude to bring in Codex");
  await stage.hold(400);
  await stage.type(PROMPT, (text) => chat.draft(text));
  await stage.hold(500);
  await chat.draft("");
  await chat.add("user", PROMPT);
  await chat.working(true);
  await stage.hold(900);

  await chat.add(
    "text",
    "I'll hand this to Codex and review the fix when it's done.",
  );

  await stage.hold(700);
  await stage.caption("Codex starts on the task");
  await chat.add("tool", "Started a task with Codex");
  await chat.addTaskCard(storyTask.id, conversation);
  await chat.showPreview();
  await stage.hold(1700);
  await stage.still("1-delegate");

  await stage.caption("Open the task to follow along");
  await stage.click(view.locator('[data-press-key="open-task"]').last());
  await chat.openPane();
  await stage.rest();
  await stage.hold(1500);
  await stage.still("2-plan");

  move({ step: STEP.asking });
  await shown("Input needed");
  await stage.caption("Codex asks which fix to make");
  await stage.hold(3000);
  await stage.still("3-question");

  await stage.caption("Claude answers the question");

  await chat.add(
    "text",
    "Codex is asking. I'll pick the token check, since that's the real bug.",
  );

  await stage.hold(600);
  move({ step: STEP.fixing });
  await shown("Parent agent answered");
  await chat.add("tool", "Answered Codex: Change the token check");
  await stage.hold(700);
  await stage.still("4-answered");

  await stage.caption("Codex works through its plan");
  await stage.hold(500);
  move({ step: STEP.testing });
  await stage.hold(1900);
  await stage.still("5-testing");
  move({ step: STEP.replying });
  await shown("Still working");
  await stage.still("6-steps-done");

  await stage.stream(STREAM_MS, (streamed) =>
    move({ step: STEP.replying, streamed }),
  );

  await stage.caption("Codex replies with the fix");
  move({ step: STEP.done });
  await stage.hold(2900);
  await chat.add("tool", "Read Codex's reply and changes");
  await stage.hold(500);
  await stage.still("7-replied");

  await stage.caption("Claude confirms the fix");
  await stage.hold(500);
  await chat.working(false);

  await chat.add("text", "Codex fixed the token check, and all 48 tests pass.");

  await stage.hold(2900);
  await stage.still("8-final");
}
