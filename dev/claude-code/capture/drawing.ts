import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";

import type { FrameLocator, Page } from "@playwright/test";

import { MCP_SERVER } from "../../../src/hosts/claude-code/mod/panel-call.ts";
import type { Size } from "../../panel/capture/panel-layout.ts";
import {
  replayFrame,
  type DesktopWindow,
  type PaneEvent,
  type PaneScroll,
} from "./desktop.ts";
import { cli, type Session } from "./session.ts";

type Element = {
  props?: { key?: string; label?: string };
  press?: { plugin: string; handle: number };
  children?: (Element | string)[];
};

type Reply = {
  request_id: string;
  error?: string;
  response?: {
    tree?: Element;
    handled?: boolean;
    mcpServers?: { name: string; status: string }[];
  };
};

function find(tree: Element, key: string): Element | undefined {
  if (
    tree.props?.key === key ||
    tree.props?.label === key ||
    tree.children?.includes(key)
  ) {
    return tree;
  }

  for (const child of tree.children ?? []) {
    if (typeof child === "string") continue;
    const match = find(child, key);
    if (match) return match;
  }

  return undefined;
}

/** Open a pane in an isolated Claude Code stream-json session. */
export async function openPane(
  { plugin, start }: Session,
  surface: string,
  { width: columns, height: rows }: Size,
  notify: (event: PaneEvent) => void,
  onClose?: () => void,
) {
  const child = start(cli, [
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--setting-sources",
    "project",
    "--plugin-dir",
    plugin,
  ]);

  const send = (message: object) =>
    child.stdin.write(JSON.stringify(message) + "\n");

  // Desktop can request a redraw while an input acknowledgement is in flight.
  const pending = new Map<string, PromiseWithResolvers<Reply["response"]>>();
  const lines = createInterface({ input: child.stdout });

  let closed = false;

  lines.on("line", (line) => {
    const msg = JSON.parse(line) as
      | { type: "system"; subtype: "ui_invalidate" }
      | ({ type: "system"; subtype: "ui_scroll" } & PaneScroll)
      | { type: "control_response"; response?: Reply };

    if (msg.type !== "control_response") {
      if (msg.subtype === "ui_invalidate") notify({ type: "invalidate" });

      if (msg.subtype === "ui_scroll") {
        const { component, instance_id, offset, follow_end } = msg;

        notify({
          type: "scroll",
          scroll: { component, instance_id, offset, follow_end },
        });
      }

      return;
    }

    const reply = msg.response;
    if (!reply) return;

    const call = pending.get(reply.request_id);
    pending.delete(reply.request_id);
    if (reply.error) call?.reject(new Error(reply.error));
    else call?.resolve(reply.response);
  });

  const stopped = new Error("Claude Code stopped. Check the CLI installation.");

  lines.on("error", (error) => {
    for (const call of pending.values()) call.reject(error);
    lines.close();
  });

  lines.on("close", () => {
    closed = true;
    onClose?.();
    for (const call of pending.values()) call.reject(stopped);
  });

  function request(subtype: string, fields: object = {}) {
    if (closed) throw stopped;
    const id = crypto.randomUUID();
    const call = Promise.withResolvers<Reply["response"]>();
    pending.set(id, call);

    send({
      type: "control_request",
      request_id: id,
      request: { ...fields, subtype },
    });

    return call.promise;
  }

  const client = { client_id: "capture", surface };

  await request("initialize");

  await request("ui_attach", {
    ...client,
    viewport: { columns, rows, isFullscreen: true },
    draws: ["Pane", "AbovePrompt", "ToolUse"],
  });

  // A cold fixture server can still be starting when the CLI accepts commands.
  const deadline = Date.now() + 10_000;

  for (;;) {
    const status = (await request("mcp_status"))?.mcpServers?.find(
      (server) => server.name === MCP_SERVER,
    )?.status;

    if (status === "connected") break;

    if (status === "failed" || Date.now() >= deadline) {
      throw new Error(
        `Claude Code fixture server did not connect (${status ?? "missing"}).`,
      );
    }

    await delay(80);
  }

  await request("ui_panes", client);
  send({ type: "user", message: { role: "user", content: "/delegated-work" } });

  return async (subtype: string, fields: object) => {
    const reply = await request(subtype, { ...fields, ...client });

    if (reply?.handled === false) {
      throw new Error("Claude Code did not handle " + subtype);
    }

    return reply;
  };
}

export function paneFields({ width, height }: Size) {
  return {
    placement: "dock",
    component: "Pane",
    instance_id: "delegated-work",
    props: {
      title: "Delegated Work",
      isFocused: true,
      bodyColumns: width,
      bodyRows: height,
      scroll: { offset: 0, bodyRows: height },
    },
  };
}

/** Keep the CLI's stream-json UI protocol out of the scenario definitions. */
export async function drawing(
  session: Session,
  surface: string,
  size: Size,
  steps: Step[],
  onFrame: (tree: object) => void,
  page?: Page,
) {
  const request = await openPane(session, surface, size, (event) => {
    if (!page) return;

    void replayFrame(page)
      .evaluate(
        (event) => (window as unknown as DesktopWindow).notify(event),
        event,
      )
      .catch(() => {});
  });

  const frame = await navigate(request, paneFields(size), steps, onFrame);

  if (page) await page.exposeFunction("relay", request);

  return frame;
}

type Step =
  string | { wait: string; absent?: string; submit?: string; back?: string };

/** Use the same CLI controls for capture scenes and dev host links. */
export async function navigate(
  request: Awaited<ReturnType<typeof openPane>>,
  fields: object,
  steps: Step[],
  onFrame?: (tree: object) => void,
) {
  const render = async () => {
    const tree = (await request("ui_render", fields))?.tree;
    if (tree) onFrame?.(tree);

    return tree;
  };

  async function press(target: Element, key: string) {
    const response = await request("ui_press", {
      ...target.press,
      key,
      press_id: crypto.randomUUID(),
    });

    if (!response?.handled) {
      throw new Error("Claude Code missed the press on " + key);
    }
  }

  let frame: Element | undefined;

  for (const step of steps) {
    const {
      wait: key,
      absent,
      submit,
    } = typeof step === "string" ? { wait: step } : step;

    let back = typeof step === "string" ? undefined : step.back;
    const deadline = Date.now() + 10000;

    for (;;) {
      frame = await render();

      if (frame && back) {
        const button = find(frame, back);

        if (button) {
          await press(button, back);
          back = undefined;
          continue;
        }
      }

      const target = frame && find(frame, key);

      if (frame && target && !(absent && find(frame, absent))) {
        if (submit !== undefined) {
          await request("ui_input", {
            ...target.press,
            key,
            kind: "submit",
            value: submit,
          });

          frame = undefined;
        } else if (typeof step === "string") {
          await press(target, key);
          frame = undefined;
        }

        break;
      }

      if (Date.now() > deadline) {
        throw new Error(
          `Timed out waiting for ${key}. Check the fixture's panel_call connection and navigation.`,
        );
      }

      await delay(80);
    }
  }

  frame ??= await render();
  if (!frame) throw new Error("Claude Code did not draw the pane.");

  return frame;
}

/** Wait for the host frame and the requested mod view. */
export async function waitForClaudePane(
  page: Page,
  panel: FrameLocator,
  params: URLSearchParams,
) {
  await page.locator(".frame iframe").waitFor();

  await page
    .locator(".preview-status[role=status]")
    .waitFor({ state: "hidden" });

  const error = await page
    .locator(".preview-status[role=alert]")
    .allTextContents();

  if (error.length) throw new Error(error.join(", "));

  if (params.has("dw_task") && !params.has("dw_page")) {
    const key = params.has("dw_tab") ? "page-back" : "task-back";
    await panel.locator(`[data-press-key="${key}"]`).waitFor();
  } else {
    await panel.locator("[data-press-key]").first().waitFor();

    await panel
      .getByText("Loading tasks…", { exact: true })
      .waitFor({ state: "hidden" });
  }

  await panel
    .getByText("Loading messages…", { exact: true })
    .waitFor({ state: "hidden" });
}
