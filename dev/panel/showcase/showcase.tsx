// A Codex-like window with the real panel beside it, for the Codex demo.
// demo.ts plays it through window.showScene. ?theme=light|dark picks the theme.
import "./showcase.css";

import { useEffect, useState } from "react";

import { CodexThread } from "./codex/codex-thread.tsx";
import { StoryFeed } from "./story-feed.ts";
import { StoryPanel, type Theme } from "./story-panel.tsx";
import { chat, STEP, storyAt, type Moment } from "./story.ts";

/** What the window shows at one time. */
export type Scene = {
  /** How many of the chat's items show. */
  items: number;
  working?: string;
  draft?: string;
  /** Codex opens the panel inline, then expands it into the side pane. */
  panel?: "loading" | "inline" | "side";
  moment: Moment;
};

export type ShowcaseWindow = Window & {
  showScene?: (patch: Partial<Scene>) => void;
};

const opening: Scene = { items: 0, moment: { step: STEP.reading } };

const theme: Theme =
  new URLSearchParams(location.search).get("theme") === "light"
    ? "light"
    : "dark";

// The only export, so Fast Refresh can swap it in place. main.tsx mounts it.
export function Showcase() {
  const [scene, setScene] = useState(opening);
  const { items, working, draft, panel, moment } = scene;
  const [feed] = useState(() => new StoryFeed(opening.moment));
  const { now } = storyAt(moment);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;

    (window as ShowcaseWindow).showScene = (patch) =>
      setScene((current) => ({ ...current, ...patch }));
  }, []);

  useEffect(() => feed.set(moment), [feed, moment]);
  const embedded = panel === "loading" || panel === "inline";

  return (
    <main className={`window${panel === "side" ? " split" : ""}`}>
      <CodexThread
        items={chat.slice(0, items)}
        working={working}
        draft={draft}
        embed={
          embedded
            ? {
                loaded: panel === "inline",
                app: (
                  <StoryPanel
                    feed={feed}
                    theme={theme}
                    mode="inline"
                    now={now}
                  />
                ),
              }
            : undefined
        }
      />
      {/* The panel loads behind its closed pane, so it opens ready. */}
      <aside className="side-pane">
        <StoryPanel feed={feed} theme={theme} mode="fullscreen" now={now} />
      </aside>
    </main>
  );
}
