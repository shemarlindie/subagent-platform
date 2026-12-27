import type { ChatChild } from "../../../../../core/shared/tasks/conversation/child-chat.ts";
import { Icon } from "../../../../shared/components/icons/icons.tsx";
import { MarkdownView } from "../../../file-preview/markdown/markdown-view.tsx";
import { childHistoryMarker } from "../../shared/child-agent-icons.ts";

export function ChildHistory({ item }: { item: ChatChild }) {
  if (!item.rows.length) {
    return <p className="chat-child-empty">No recorded activity.</p>;
  }

  return (
    <ol className="chat-child-history">
      {item.rows.map((row, index) => {
        const marker = childHistoryMarker(row, item.rows[index - 1]);

        return (
          <li key={row.id} data-outcome={row.outcome}>
            {marker && <Icon {...marker} size={14} />}
            {row.kind === "tool" ? (
              <span className="chat-child-command">
                {row.failed && <strong>Failed </strong>}
                {row.text}
              </span>
            ) : (
              <MarkdownView content={row.text} />
            )}
          </li>
        );
      })}
    </ol>
  );
}
