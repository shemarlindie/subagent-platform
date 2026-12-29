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

    if (!list) return;
    const tabs = list.querySelectorAll<HTMLElement>('[role="tab"]');
    const active = Array.from(tabs).find((tab) => tab.id === activeTabId);
    if (!active) return;

    const reveal = () => scrollChildIntoView(list, active, TAB_EDGE_GAP);
    reveal();

    if (
      typeof ResizeObserver === "undefined" ||
      list.dataset.orientation === "vertical"
    ) {
      return;
    }

    const observer = new ResizeObserver(reveal);
    observer.observe(list);

    // A badge on an earlier tab can push the selected tab out of view.
    for (const tab of tabs) {
      observer.observe(tab);
      if (tab === active) break;
    }

    return () => observer.disconnect();
  }, [activeTabId, layoutKey]);

  return listRef;
}
