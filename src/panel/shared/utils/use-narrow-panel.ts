import { useState, useSyncExternalStore } from "react";

/** Match the panel's single-column layout, including changes while it is open. */
export function useNarrowPanel() {
  const [query] = useState(() => {
    const media = window.matchMedia("(max-width: 640px)");

    return {
      matches: () => media.matches,
      subscribe: (listener: () => void) => {
        media.addEventListener("change", listener);

        return () => media.removeEventListener("change", listener);
      },
    };
  });

  return useSyncExternalStore(query.subscribe, query.matches);
}
