import { resolve, sep } from "node:path";

import type { Plugin, WebSocketClient } from "vite";

import type { fixtureClockPlugin } from "../panel/capture/comparison-sources.ts";
import type { Size } from "../panel/capture/panel-layout.ts";
import type { Settings } from "../panel/host/host-helpers.ts";
import type { PaneEvent } from "./capture/desktop.ts";
import { navigate, openPane } from "./capture/drawing.ts";
import { renderer } from "./capture/renderer.ts";
import { openManage } from "./capture/scenes.ts";
import { withSession, type FixtureCall } from "./capture/session.ts";

type Launch = {
  action: "open";
  host: Settings;
  task?: string;
  tab?: string;
  section?: string;
  size: Size;
  fields: object;
};

function linkSteps({ tab, section }: Launch) {
  if (section !== undefined) {
    return [
      ...openManage,
      "manage-settings",
      ...(section ? ["settings-" + section] : [{ wait: "settings-task" }]),
    ];
  }

  if (tab === "chat") return ["conversation"];

  return tab ? ["tab-" + tab] : [];
}

export type PreviewCommand =
  | { action: "renderer" }
  | Launch
  | { action: "request"; id: string; method: string; fields: object }
  | { action: "close" };

export type PreviewEvent =
  | { type: "renderer"; html: string }
  | { type: "ready"; tree: object }
  | { type: "stale" }
  | PaneEvent
  | { type: "response"; id: string; result: unknown }
  | { type: "call"; call: FixtureCall }
  | { type: "error"; message: string };

const paneMethods = new Set([
  "ui_render",
  "ui_input",
  "ui_press",
  "ui_select",
  "ui_scroll",
]);

type Tab = {
  key: string;
  send: (event: PreviewEvent) => void;
  close: () => void;
  relay?: Awaited<ReturnType<typeof openPane>>;
};

/** One fixture CLI per Vite connection. A remount replaces the session. */
export function claudePreview(): Plugin {
  let comparison: ReturnType<typeof fixtureClockPlugin>["api"] | undefined;
  const prefix = "/__mod-" + crypto.randomUUID();
  let assets: Awaited<ReturnType<typeof renderer>> | undefined;
  const tabs = new Map<WebSocketClient, Tab>();
  const running = new Set<Promise<void>>();

  async function handle(
    { key, command }: { key: string; command: PreviewCommand },
    client: WebSocketClient,
  ) {
    const send = (event: PreviewEvent) =>
      client.send("preview:event", { key, event });

    const tab = tabs.get(client);

    try {
      if (command.action === "renderer") {
        assets ??= await renderer(prefix);
        send({ type: "renderer", html: assets.html });
      } else if (command.action === "open") {
        tab?.close();
        const done = Promise.withResolvers<void>();

        const close = () => {
          client.socket.off("close", close);
          tabs.delete(client);
          done.resolve();
        };

        const current: Tab = { key, send, close };
        client.socket.once("close", close);
        tabs.set(client, current);

        await withSession(
          command.host.theme,
          comparison?.bundle,
          async (session) => {
            if (tabs.get(client) !== current) return;

            current.relay = await openPane(
              session,
              "desktop",
              command.size,
              send,
              done.resolve,
            );

            const tree = await navigate(
              current.relay,
              command.fields,
              linkSteps(command),
            );

            send({ type: "ready", tree });
            await done.promise;
          },
          { host: command.host, task: command.task },
          {
            time: comparison?.time,
            closed: done.promise,
            onCall: (call) => send({ type: "call", call }),
          },
        );

        if (tabs.get(client) === current) {
          throw new Error(
            "Claude Code stopped. Check the CLI installation and relaunch.",
          );
        }
      } else if (tab?.key === key) {
        if (command.action === "close") {
          tab.close();
        } else if (tab.relay && paneMethods.has(command.method)) {
          const result = await tab.relay(command.method, command.fields);
          send({ type: "response", id: command.id, result });
        }
      }
    } catch (error) {
      const current = tabs.get(client);

      if (command.action !== "renderer") {
        if (current?.key !== key) return;
        current.close();
      }

      send({
        type: "error",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return {
    name: "claude-preview",
    apply: "serve",
    configureServer(server) {
      comparison = server.config.plugins.find(
        (p) => p.name === "comparison-fixture-clock",
      )?.api;

      if (!comparison) {
        const sources = [
          "src/hosts/claude-code/mod",
          "src/panel",
          "src/core/shared",
          "src/providers",
          "assets/icons",
        ].map((dir) => resolve(dir) + sep);

        server.watcher.add(sources);

        server.watcher.on("change", (file) => {
          if (!sources.some((dir) => file.startsWith(dir))) return;

          for (const tab of tabs.values()) tab.send({ type: "stale" });
        });
      }

      server.middlewares.use(prefix, (req, res) => {
        const file = assets?.file(req.url?.split("?")[0] ?? "");

        if (!file) {
          res.writeHead(404).end();

          return;
        }

        res
          .writeHead(200, {
            "Content-Type": file.contentType,
            "Cross-Origin-Resource-Policy": "same-origin",
          })
          .end(file.body);
      });

      server.ws.on("preview:command", (data, client) => {
        const job = handle(data, client);
        running.add(job);
        void job.finally(() => running.delete(job));
      });
    },
    async closeBundle() {
      for (const tab of tabs.values()) tab.close();
      await Promise.all(running);
    },
  };
}
