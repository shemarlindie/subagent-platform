// A Codex-like window with the real panel beside it, for the Codex demo.
// demo.ts plays it through window.showScene. ?theme=light|dark picks the theme.
import "./codex-window.css";

import { useCallback, useEffect, useState } from "react";

import type { Moment } from "../story.ts";
import type { CodexEmbed } from "./codex-app-item.tsx";
import { CodexThread } from "./codex-thread.tsx";
import { StoryFeed } from "./story-feed.ts";
import { StoryPanel, type Theme } from "./story-panel.tsx";
import { chat, STEP, storyAt } from "./story.ts";

/** What the window shows at one time. */
export type Scene = {
  /** How many of the chat's items show. */
  items: number;
  working?: string;
  draft?: string;
  /** The panel opens inline, then its button expands it into the side pane. */
  panel: CodexEmbed["panel"];
  moment: Moment;
};

export type ShowcaseWindow = Window & {
  showScene?: (patch: Partial<Scene>) => void;
};

const opening: Scene = {
  items: 1,
  working: "Reading the returns",
  panel: "loading",
  moment: { step: STEP.research },
};

const theme: Theme =
  new URLSearchParams(location.search).get("theme") === "light"
    ? "light"
    : "dark";

// The only export, so Fast Refresh can swap it in place. main.tsx mounts it.
export function CodexWindow() {
  const [scene, setScene] = useState(opening);
  const { items, working, draft, panel, moment } = scene;
  const [feed] = useState(() => new StoryFeed(opening.moment));
  const { now } = storyAt(moment);

  const openSide = useCallback(
    () => setScene((current) => ({ ...current, panel: "side" })),
    [],
  );

  useEffect(() => {
    document.documentElement.dataset.theme = theme;

    (window as ShowcaseWindow).showScene = (patch) =>
      setScene((current) => ({ ...current, ...patch }));
  }, []);

  useEffect(() => feed.set(moment), [feed, moment]);

  return (
    <main className={`window${panel === "side" ? " split" : ""}`}>
      <CodexThread
        items={chat.slice(0, items)}
        working={working}
        done={chat[items]?.kind === "user"}
        draft={draft}
        embed={{
          panel,
          app: (
            <StoryPanel
              feed={feed}
              theme={theme}
              mode="inline"
              now={now}
              onExpand={openSide}
            />
          ),
        }}
      />
      {/* The panel loads behind its closed pane, so it opens ready. */}
      <aside className="side-pane">
        <StoryPanel feed={feed} theme={theme} mode="fullscreen" now={now} />
      </aside>
    </main>
  );
}
