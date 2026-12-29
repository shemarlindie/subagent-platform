import { useSyncExternalStore } from "react";

import { onVisibilityChange } from "./document-visibility.ts";

const visible = () => !document.hidden;

/** Whether the page is on screen: false while its tab, window or host panel is hidden. */
export function useDocumentVisible() {
  return useSyncExternalStore(onVisibilityChange, visible, visible);
}
