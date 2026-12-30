import { useLayoutEffect, useRef, useState, type RefObject } from "react";

/** Keep browsing position separate from the temporary search results. */
export function useSettingsSearchView(form: RefObject<HTMLFormElement | null>) {
  const [query, updateQuery] = useState("");
  const active = query.trim().length > 0;
  const saved = useRef<{ page: HTMLElement; top: number } | null>(null);

  const setQuery = (next: string) => {
    // Capture on the first edit. The user can scroll after focusing the field.
    if (!active && next.trim()) {
      const page = form.current?.closest<HTMLElement>(".page-frame");
      if (page) saved.current = { page, top: page.scrollTop };
    }

    updateQuery(next);
  };

  useLayoutEffect(() => {
    if (active || !saved.current) return;
    const { page, top } = saved.current;
    saved.current = null;
    page.scrollTop = top;

    // The browser clamps the position while panels reopen. Retry as they grow
    // unless the user has scrolled since.
    let clamped = page.scrollTop;
    const sections = form.current?.querySelector(".settings-sections-layer");

    if (clamped === top || !sections || typeof ResizeObserver === "undefined") {
      return;
    }

    const observer = new ResizeObserver(() => {
      if (page.scrollTop !== clamped) return observer.disconnect();
      page.scrollTop = top;
      clamped = page.scrollTop;
      if (clamped === top) observer.disconnect();
    });

    observer.observe(sections);

    return () => observer.disconnect();
  }, [active, form]);

  return { query, setQuery };
}
