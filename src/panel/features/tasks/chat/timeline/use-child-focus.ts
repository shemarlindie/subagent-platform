import {
  useCallback,
  useLayoutEffect,
  useRef,
  type TransitionEvent,
} from "react";

/** Keep keyboard focus on the same child when it moves between the footer and history. */
export function useChildFocus(selected?: string) {
  const disclosures = useRef(new Map<string, HTMLElement>());
  const restore = useRef<string>(undefined);

  const watchFocus = useCallback((id: string, node: HTMLElement) => {
    disclosures.current.set(id, node);

    return () => {
      if (disclosures.current.get(id) === node) disclosures.current.delete(id);
      if (node.contains(document.activeElement)) restore.current = id;
    };
  }, []);

  useLayoutEffect(() => {
    const previous = restore.current;
    if (!previous) return;
    restore.current = undefined;

    if (document.activeElement === document.body) {
      disclosures.current
        .get(previous)
        ?.querySelector("button")
        ?.focus({ preventScroll: true });
    }
  });

  // Reveal the chosen history once it opens, without following later updates.
  const revealSelected = useCallback(() => {
    if (!selected) return;
    disclosures.current.get(selected)?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  useLayoutEffect(revealSelected, [revealSelected]);

  function historyTransition(event: TransitionEvent) {
    if (event.propertyName === "height") revealSelected();
  }

  return { watchFocus, historyTransition };
}
