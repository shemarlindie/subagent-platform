import { randomUUID, type UUID } from "node:crypto";
import { PassThrough } from "node:stream";

import type {
  Query,
  SDKMessage,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";

import type { RunContext } from "../../../../core/service/features/providers/types.ts";
import { logError } from "../../../../core/service/platform/logging/logger.ts";
import { slashCommand } from "../../../../core/shared/tasks/conversation/commands.ts";
import type { SettingsReader } from "../configuration/session-settings.ts";

/** Claude Code reports when it takes or drops a queued message. */
type CommandLifecycle = {
  type: "command_lifecycle";
  command_uuid: string;
  session_id?: string;
  state: "queued" | "started" | "completed" | "cancelled";
};

export type ClaudeFrame = SDKMessage | CommandLifecycle;

/** Controls available at runtime but missing from the SDK's Query type. */
export type ClaudeQuery = Query &
  SettingsReader & {
    interrupt(options: { cancelQueued: true }): Promise<unknown>;
    cancelAsyncMessage(uuid: string): Promise<boolean>;
  };

/** Owns the prompt and pending steers for one streaming query. */
export class ClaudeTurnInput {
  readonly inbox = new PassThrough({ objectMode: true });
  readonly abortController = new AbortController();
  private promptId = randomUUID();
  private steers = new Map<string, string>();
  private ending = false;
  private fallback?: ReturnType<typeof setTimeout>;
  private interrupt?: () => void;
  promptState?: CommandLifecycle["state"];

  constructor(private c: RunContext) {}

  start(stream: ClaudeQuery, prompt: string) {
    const { signal } = this.c;

    // Give Claude Code time to save its session before stopping the process.
    this.interrupt = () => {
      this.fallback = setTimeout(() => this.abortController.abort(), 10_000);

      Promise.resolve()
        .then(() => stream.interrupt({ cancelQueued: true }))
        .catch((error: unknown) => {
          logError("provider.interrupt_fallback", error);
          this.abortController.abort();
        });
    };

    signal.addEventListener("abort", this.interrupt, { once: true });

    this.send(prompt, this.promptId);
    this.c.promptSent();

    this.c.acceptSteers(({ id, text }) => {
      // Slash commands need their own turn.
      if (this.ending || signal.aborted || slashCommand(text)) return false;
      const uuid = randomUUID();
      this.steers.set(uuid, id);
      this.send(text, uuid, "next");

      return true;
    });
  }

  private send(text: string, uuid: UUID, priority?: "next") {
    this.inbox.write({
      type: "user",
      message: { role: "user", content: text },
      session_id: "",
      parent_tool_use_id: null,
      uuid,
      ...(priority && { priority }),
    } satisfies SDKUserMessage);
  }

  /** Reports whether Claude took a steer and owes a reply to it. */
  update({ command_uuid: uuid, state }: CommandLifecycle) {
    if (uuid === this.promptId) {
      // An interrupt before startup cancels the prompt without a result.
      if (state === "cancelled" && this.promptState !== "started") {
        this.c.promptHeld();
        throw new Error("Claude cancelled the prompt before it started");
      }

      this.promptState = state;

      return false;
    }

    const id = this.steers.get(uuid);
    if (!id || (state !== "started" && state !== "cancelled")) return false;
    this.steers.delete(uuid);
    if (state === "cancelled") return false;

    this.c.steerTaken(id);
    // A steer running as its own turn can take more.
    this.ending = false;

    return true;
  }

  /** A failed withdrawal can still cancel a steer when it reaches the queue. */
  get waitingForSteer() {
    return this.ending && this.steers.size > 0;
  }

  /** Withdraw steers the final message didn't take. */
  async withdraw(stream: ClaudeQuery) {
    this.ending = true;

    for (const uuid of this.steers.keys()) {
      if (await stream.cancelAsyncMessage(uuid).catch(() => false)) {
        this.steers.delete(uuid);
      }
    }
  }

  close() {
    clearTimeout(this.fallback);

    if (this.interrupt) {
      this.c.signal.removeEventListener("abort", this.interrupt);
    }

    this.inbox.end();
  }
}
