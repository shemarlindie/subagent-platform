import { useLayoutEffect, useRef } from "react";

import type { ChatRow } from "../chat-model.ts";

/**
 * Lets messages that arrive after a task's Chat has shown ease in, and reports
 * every intermediate history height so the reading scroll can follow it.
 */
export function useHistoryMotion(
  taskId: string | undefined,
  loading: boolean,
  items: ChatRow[] | undefined,
  onContentChange: () => void,
) {
  const shown = useRef(false);
  const historyRef = useRef<HTMLDivElement>(null);
  const pendingRef = useRef<HTMLDivElement>(null);
  const firstShown = useRef<string>(undefined);

  // Earlier pages are prepended without an entrance animation.
  const start =
    items?.findIndex((item) => item.id === firstShown.current) ?? -1;

  const animate = !loading && shown.current;

  useLayoutEffect(() => {
    if (!loading) shown.current = true;
    firstShown.current = items?.[0]?.id;
  }, [items, loading]);

  useLayoutEffect(() => {
    const history = historyRef.current;
    if (!history || typeof ResizeObserver === "undefined") return;

    // One observer follows every message's intermediate height, without
    // remeasuring the whole conversation once for each row that resized.
    const observer = new ResizeObserver(onContentChange);
    observer.observe(history);
    // An approval can arrive after the history has settled.
    if (pendingRef.current) observer.observe(pendingRef.current);

    return () => observer.disconnect();
  }, [onContentChange, taskId]);

  return {
    historyRef,
    pendingRef,
    arrivingAt: (index: number) => animate && index >= start,
  };
}
