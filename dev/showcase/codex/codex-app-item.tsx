import type { ReactNode } from "react";

import { CodexIcon } from "./codex-icon.tsx";

/** An app Codex opens inline, then expands into the side pane. */
export type CodexEmbed = {
  panel: "loading" | "inline" | "side";
  app: ReactNode;
};

type CodexAppItemProps = { name: string; embed?: CodexEmbed };

/**
 * An app Codex opened from a tool result. While opening, Codex shows it inline
 * in a card under its row. Expanded, only the row stays.
 */
export function CodexAppItem({ name, embed }: CodexAppItemProps) {
  const opening = embed?.panel === "loading";
  const inline = embed?.panel === "inline";

  const row = (
    <div className="codex-row">
      <CodexIcon name="extension" />
      {opening ? `Opening ${name}` : `Opened ${name}`}
      {opening ? (
        <span className="codex-spinner" aria-hidden="true" />
      ) : (
        <CodexIcon name="expand" />
      )}
      {inline && <CodexIcon name="chevron" className="codex-embed-chevron" />}
    </div>
  );

  if (!embed) return row;

  // The app loads behind its row, so the card opens on a ready panel. It stays
  // mounted in the side pane, so the card can ease closed.
  return (
    <div className={`codex-embed${inline ? " inline" : ""}`}>
      {row}
      <div className="codex-embed-app">{embed.app}</div>
    </div>
  );
}
