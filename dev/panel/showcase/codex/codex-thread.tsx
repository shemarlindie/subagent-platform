import "./codex.css";
import "../thread.css";

import type { CodexItem } from "../story.ts";
import type { CodexEmbed } from "./codex-app-item.tsx";
import { CodexComposer } from "./codex-composer.tsx";
import { CodexThreadItem } from "./codex-thread-item.tsx";

type CodexThreadProps = {
  items: CodexItem[];
  /** Codex's status line while it works. */
  working?: string;
  /** Codex has finished, so its status line leaves. */
  done?: boolean;
  /** What the user has typed in the composer. */
  draft?: string;
  /** The app Codex is showing inline. */
  embed?: CodexEmbed;
};

/** Codex's conversation column. */
export function CodexThread(props: CodexThreadProps) {
  const { items, working, done, draft, embed } = props;

  return (
    <section className="codex-thread" aria-label="Codex">
      <div className="codex-scroll">
        <div className="codex-items showcase-thread">
          {items.map((item, i) => (
            <CodexThreadItem key={i} item={item} embed={embed} />
          ))}
          {working && (
            <div className={`codex-working${done ? " leaving" : ""}`}>
              <span key={working}>{working}</span>
            </div>
          )}
        </div>
      </div>
      <CodexComposer working={!!working && !done} draft={draft} />
    </section>
  );
}
