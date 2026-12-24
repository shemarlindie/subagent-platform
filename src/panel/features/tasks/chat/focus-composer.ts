/**
 * Moves focus from a notice that is going away to the open task's composer, or
 * to the selected tab while another tab hides Chat.
 */
export function focusComposer(notice: HTMLElement | null) {
  if (!notice?.contains(document.activeElement)) return;

  const view = notice.closest(".task-view");
  const composer = view?.querySelector(".chat-composer");

  (
    composer?.querySelector<HTMLElement>("textarea, [contenteditable=true]") ??
    composer?.querySelector("button")
  )?.focus();

  if (notice.contains(document.activeElement)) {
    view?.querySelector<HTMLElement>("[role=tab][aria-selected=true]")?.focus();
  }
}
