import "./codex.css";

import { useAutoAnimate } from "@formkit/auto-animate/react";

import type { CodexItem } from "../story.ts";
import type { CodexEmbed } from "./codex-app-item.tsx";
import { CodexComposer } from "./codex-composer.tsx";
import { codexListEffects } from "./codex-list-motion.ts";
import { CodexThreadItem } from "./codex-thread-item.tsx";

type CodexThreadProps = {
  items: CodexItem[];
  /** Codex's status line while it works. */
  working?: string;
  /** What the user has typed in the composer. */
  draft?: string;
  /** The app Codex is showing inline. */
  embed?: CodexEmbed;
};

/** Codex's conversation column. */
export function CodexThread(props: CodexThreadProps) {
  const { items, working, draft, embed } = props;
  const [itemsRef] = useAutoAnimate<HTMLDivElement>(codexListEffects);

  return (
    <section className="codex-thread" aria-label="Codex">
      <div className="codex-scroll">
        <div className="codex-items" ref={itemsRef}>
          {items.map((item, i) => (
            <CodexThreadItem key={i} item={item} embed={embed} />
          ))}
          {working && <div className="codex-working">{working}</div>}
        </div>
      </div>
      <CodexComposer working={!!working} draft={draft} />
    </section>
  );
}
