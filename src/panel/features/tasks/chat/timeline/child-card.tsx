import { Collapsible } from "@base-ui/react/collapsible";
import { useCallback, useRef } from "react";

import type { ChatChild } from "../../../../../core/shared/tasks/conversation/child-chat.ts";
import { Chevron } from "../../../../shared/components/chevron.tsx";
import { Icon } from "../../../../shared/components/icons/icons.tsx";
import { useAnimatedHeight } from "../../../../shared/components/motion/use-animated-height.ts";
import { ChildHistory } from "./child-history.tsx";
import { childSummary } from "./child-turns.ts";

type ChildCardProps = {
  watchFocus: (id: string, node: HTMLElement) => () => void;
  child: ChatChild;
  pinned: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  arriving: boolean;
};

export function ChildCard({
  watchFocus,
  child,
  pinned,
  open,
  onOpenChange,
  arriving,
}: ChildCardProps) {
  const { status, icon, preview } = childSummary(child, pinned);
  const root = useRef<HTMLDivElement>(null);

  const mount = useCallback(
    (node: HTMLDivElement | null) => {
      root.current = node;

      return node ? watchFocus(child.id, node) : undefined;
    },
    [watchFocus, child.id],
  );

  useAnimatedHeight(root, child.event_id, arriving);

  return (
    <Collapsible.Root
      ref={mount}
      className="chat-child"
      data-chat-item={child.id}
      open={open}
      onOpenChange={onOpenChange}
    >
      <Collapsible.Trigger
        className="chat-child-trigger"
        title={open ? "Hide history" : "View history"}
      >
        <Icon name={icon} size={16} />
        <span className="chat-child-name text-ellipsis">{child.name}</span>
        <span className="chat-child-status text-ellipsis" title={status}>
          {status}
        </span>
        <Chevron size={10} />
        {!open && preview && (
          <span className="chat-child-latest">{preview}</span>
        )}
      </Collapsible.Trigger>
      <Collapsible.Panel className="collapse-panel">
        <ChildHistory item={child} />
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}
