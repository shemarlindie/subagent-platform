import type { ChatItem } from "../../../../../core/shared/tasks/conversation/chat.ts";
import type { ChatChild } from "../../../../../core/shared/tasks/conversation/child-chat.ts";
import { childLifecycleIcons as icons } from "../../shared/child-agent-icons.ts";
import type { Task } from "../../types.ts";
import { responseOutcome, type TimelineItem } from "../chat-model.ts";

export function activeParentTurn(task?: Task) {
  return task?.status === "running" || task?.status === "waiting"
    ? task.turn
    : undefined;
}

function ended(child: ChatChild) {
  return child.lifecycle === "completed" || child.lifecycle === "interrupted";
}

/** Place each child at its finish marker or the end of its parent turn. */
export function childTurns(
  items: ChatItem[],
  latestTurn?: number,
  activeTurn?: number,
) {
  const timeline: TimelineItem[] = [];
  const endings = new Map<number, number>();
  const children: { child: ChatChild; first: number }[] = [];

  for (const item of items) {
    if (item.kind === "child") {
      children.push({ child: item, first: timeline.length });
      continue;
    }

    if (item.kind === "message" && item.message.kind === "reply") {
      endings.set(item.message.turn, timeline.length);
    } else if (item.kind === "outcome" && !endings.has(item.turn)) {
      endings.set(
        item.turn,
        responseOutcome(timeline.at(-1), item)
          ? timeline.length - 1
          : timeline.length,
      );
    }

    timeline.push(item);
  }

  const pinned: ChatChild[] = [];
  const entries: { index: number; order: number; item: TimelineItem }[] = [];

  for (const { child, first } of children) {
    const end =
      endings.get(child.turn) ??
      (child.turn === latestTurn ? timeline.length : first);

    function place(item: TimelineItem, order: number) {
      let index = first;

      while (index < end && (timeline[index]?.event_id ?? Infinity) <= order) {
        index++;
      }

      entries.push({ index: Math.min(index, end), order, item });
    }

    if (child.start) {
      place(
        {
          kind: "child-start",
          id: `start_${child.id}`,
          name: child.name,
          ...child.start,
        },
        child.start.event_id,
      );
    }

    if (child.turn === activeTurn && !ended(child)) {
      pinned.push(child);
    } else {
      place(child, child.ended_event_id ?? Infinity);
    }
  }

  // Stable sorting keeps a recovered launch before the finish at the same anchor.
  entries.sort((a, b) => a.index - b.index || a.order - b.order);

  // Insert backwards so entries with the same anchor keep their delivery order.
  for (const { index, item } of entries.reverse()) {
    timeline.splice(index, 0, item);
  }

  return { timeline, pinned };
}

/** Both panels show the latest message while active and only a result afterward. */
export function childSummary(child: ChatChild, active: boolean) {
  const latest = child.rows.at(child.latest_message_index ?? -1);

  if (active && !ended(child)) {
    return {
      status: child.lifecycle === "started" ? "Running" : "Activity observed",
      icon: icons.started,
      preview: latest?.text,
    };
  }

  const preview = latest?.kind === "result" ? latest.text : undefined;

  if (child.failed) {
    return { status: "Failed", icon: icons.interrupted, preview };
  }

  if (child.lifecycle === "completed") {
    return { status: "Finished", icon: icons.completed, preview };
  }

  if (child.lifecycle === "interrupted") {
    return { status: "Interrupted", icon: icons.interrupted, preview };
  }

  return {
    status: "Outcome not reported",
    icon: "child-agent-unknown",
    preview,
  } as const;
}
