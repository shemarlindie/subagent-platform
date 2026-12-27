import { useCallback, useLayoutEffect, useRef } from "react";

/** Restore keyboard focus when a child moves between the footer, roster and history. */
export function useChildFocus(firstId?: string) {
  const disclosures = useRef(new Map<string | null, HTMLElement>());
  const firstPinned = useRef<string>(undefined);
  const restore = useRef<string | null | undefined>(undefined);

  // React replaces a disclosure when it moves between the roster and history.
  const watchFocus = useCallback((node: HTMLElement | null) => {
    if (!node) return;
    const id = node.dataset.agent ?? null;
    disclosures.current.set(id, node);

    return () => {
      if (disclosures.current.get(id) === node) disclosures.current.delete(id);
      const element = document.activeElement;

      if (element instanceof HTMLElement && node.contains(element)) {
        restore.current =
          element.closest<HTMLElement>("[data-agent]")?.dataset.agent ?? null;
      }
    };
  }, []);

  useLayoutEffect(() => {
    const groupChild = firstPinned.current;
    firstPinned.current = firstId;
    const previous = restore.current;
    if (previous === undefined) return;
    restore.current = undefined;
    if (document.activeElement !== document.body) return;

    // A roster heading follows the remaining pinned child or its first history card.
    const mounted = disclosures.current;

    const target =
      mounted.get(previous) ??
      mounted.get(null) ??
      mounted.get(firstId ?? groupChild ?? null);

    target
      ?.querySelector<HTMLElement>("button")
      ?.focus({ preventScroll: true });
  });

  return watchFocus;
}
