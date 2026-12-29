import type {
  McpUiHostCapabilities,
  McpUiHostContext,
} from "@modelcontextprotocol/ext-apps/app-bridge";
import { useEffect, useRef, useState } from "react";

import darkStyles from "../../panel/host/host-styles-dark.json";
import lightStyles from "../../panel/host/host-styles-light.json";
import { connectPanel } from "../../panel/host/panel-bridge.ts";
import { PRODUCT_NAME } from "../story.ts";
import type { StoryFeed } from "./story-feed.ts";
import { storyAt } from "./story.ts";

export type Theme = "light" | "dark";

/** Inline in Codex's thread, or fullscreen in its side pane. */
type PanelMode = "inline" | "fullscreen";

type StoryPanelProps = {
  feed: StoryFeed;
  theme: Theme;
  mode: PanelMode;
  now: number;
  /** The user pressed the panel's expand button. */
  onExpand?: () => void;
};

type ShowcaseWindow = Window & { setShowcaseNow?: (now: number) => void };

const capabilities: McpUiHostCapabilities = {
  serverTools: {},
  openLinks: {},
  logging: {},
  message: { text: {} },
  updateModelContext: { structuredContent: {} },
};

function hostContext(theme: Theme, mode: PanelMode) {
  const styles = theme === "dark" ? darkStyles : lightStyles;

  return {
    theme,
    displayMode: mode,
    availableDisplayModes: ["inline", "fullscreen"],
    platform: "desktop",
    locale: "en-US",
    timeZone: "UTC",
    styles: styles.styles,
  } satisfies McpUiHostContext;
}

/**
 * The real panel on the story, launched once per mount. Key it to relaunch,
 * since its feed, theme and mode are fixed at launch. Keep `onExpand` stable,
 * as a new one reconnects the panel.
 */
export function StoryPanel(props: StoryPanelProps) {
  const { feed, theme, mode, now, onExpand } = props;
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState<number>();

  useEffect(() => {
    const iframe = frame.current;
    if (!iframe) return;
    const start = storyAt(feed.current()).now;

    const bridge = connectPanel(iframe, `./panel.html?now=${start}`, {
      name: "Showcase",
      capabilities,
      hostContext: hostContext(theme, mode),
      callTool: (name, args) => feed.call(name, args),
      launch: async () => feed.launch(),
      onHeight: setHeight,
      onDisplayMode: onExpand,
    });

    return () => void bridge.close();
  }, [feed, theme, mode, onExpand]);

  // The panel's clock jumps to each new event, then runs on.
  useEffect(() => {
    (frame.current?.contentWindow as ShowcaseWindow | null)?.setShowcaseNow?.(
      now,
    );
  }, [now]);

  return (
    <iframe
      ref={frame}
      title={PRODUCT_NAME}
      style={mode === "inline" ? { height } : undefined}
    />
  );
}
