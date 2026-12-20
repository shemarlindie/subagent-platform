import { useEffect, useRef } from "react";

import { scrollChildIntoView } from "../../utils/scroll-into-view.ts";

const TAB_EDGE_GAP = 12;

interface ActiveTabInViewOptions<T extends string> {
  getTabId?: (value: T) => string;
  layoutKey?: string;
}

/** Scrolls only an overflowing tab list to reveal its selected tab. */
export function useActiveTabInView<T extends string>(
  value: T,
  {
    getTabId = (tab) => `tab-${tab}`,
    layoutKey,
  }: ActiveTabInViewOptions<T> = {},
) {
  const listRef = useRef<HTMLDivElement>(null);
  const activeTabId = getTabId(value);

  useEffect(() => {
    const list = listRef.current;

    const active = Array.from(
      list?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [],
    ).find((tab) => tab.id === activeTabId);

    if (list && active) scrollChildIntoView(list, active, TAB_EDGE_GAP);
  }, [activeTabId, layoutKey]);

  return listRef;
}
