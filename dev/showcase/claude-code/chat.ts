import { basename } from "node:path";
import { fileURLToPath } from "node:url";

import type { Frame } from "@playwright/test";

import { MCP_SERVER } from "../../../src/hosts/claude-code/mod/panel-call.ts";
import { STORY_REPOSITORY } from "../story.ts";

const LAYOUT = `<section class="chat epitaxy-root">
  <div class="showcase-scroll"><div class="chat-items showcase-thread"></div></div>
  <div class="chat-slot"></div>
  <div class="chat-composer">
    <div class="chat-input"></div>
    <div class="chat-bar">
      <span>Auto</span><span class="muted">${basename(STORY_REPOSITORY)}</span>
      <span class="model">Opus 5.6 <span class="muted">Medium</span></span>
      <span class="chat-send">↑</span>
    </div>
  </div>
</section>
<aside class="side"></aside>`;

/** The Claude Code chat drawn beside the replayed pane. */
export class Chat {
  constructor(private readonly view: Frame) {}

  async mount() {
    for (const css of ["./chat.css", "../thread.css"]) {
      await this.view.addStyleTag({
        path: fileURLToPath(new URL(css, import.meta.url)),
      });
    }

    await this.view.evaluate((layout) => {
      const pane = document.querySelector("#pane");
      document.body.insertAdjacentHTML("afterbegin", layout);
      if (pane) document.querySelector(".side")?.append(pane);
    }, LAYOUT);
  }

  draft(text: string) {
    return this.view.evaluate((text) => {
      const input = document.querySelector(".chat-input");
      if (input) input.textContent = text;
    }, text);
  }

  add(kind: "user" | "text" | "tool", text: string) {
    return this.view.evaluate(
      ([kind, text]) => {
        const item = document.createElement("div");
        item.className = `chat-${kind}`;
        item.textContent = text;
        const items = document.querySelector(".chat-items");

        items?.insertBefore(item, items.querySelector(".chat-working"));
      },
      [kind, text] as const,
    );
  }

  working(on: boolean) {
    return this.view.evaluate((on) => {
      if (!on) {
        document.querySelector(".chat-working")?.classList.add("leaving");

        return;
      }

      document.querySelector(".chat-working.leaving")?.remove();

      document
        .querySelector(".chat-items")
        ?.insertAdjacentHTML(
          "beforeend",
          '<div class="chat-working"><span class="chat-dots"><i></i><i></i><i></i></span>Working…</div>',
        );
    }, on);
  }

  /** Adds the card the plugin draws under the call that started its task. */
  addTaskCard(task: string, session: string) {
    return this.view.evaluate(
      ({ props }) => {
        document
          .querySelector(".chat-working")
          ?.insertAdjacentHTML("beforebegin", '<div class="chat-card"></div>');

        (
          window as unknown as {
            mountTaskCard: (selector: string, props: object) => void;
          }
        ).mountTaskCard(".chat-card", props);
      },
      {
        props: {
          tool: `mcp__${MCP_SERVER.replaceAll(":", "_")}__start_task`,
          input: {},
          isRunning: false,
          isErrored: false,
          output: { result: { id: task, conversation_id: session } },
        },
      },
    );
  }

  /** Shows the plugin's preview above the composer. */
  showPreview() {
    return this.view.evaluate('window.mountComposerSlot(".chat-slot")');
  }

  openPane() {
    return this.view.evaluate(() => document.body.classList.add("split"));
  }
}
