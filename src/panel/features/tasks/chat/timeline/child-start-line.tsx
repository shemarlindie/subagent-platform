import { useSnapshot } from "../../../../app/state/controller-context.tsx";
import { Icon } from "../../../../shared/components/icons/icons.tsx";
import {
  formatUserDateTime,
  formatUserTime,
} from "../../../../shared/utils/user-date-time.ts";
import type { ChildStart } from "../chat-model.ts";

type ChildStartLineProps = { item: ChildStart };

/** A child's launch in the parent conversation, in the reader's time zone. */
export function ChildStartLine({ item }: ChildStartLineProps) {
  const host = useSnapshot((state) => state.host);

  return (
    <div className="chat-child-start" data-chat-item={item.id}>
      <Icon name="child-agent" size={16} />
      <span>
        <strong>{item.name}</strong> started
      </span>
      <time
        dateTime={item.timestamp}
        title={formatUserDateTime(item.timestamp, host)}
      >
        {formatUserTime(item.timestamp, host)}
      </time>
    </div>
  );
}
