/** Prevent a loading region from moving while preserving browser zoom gestures. */
export function blockUserScroll(element: HTMLElement) {
  const preventWheelScroll = (event: WheelEvent) => {
    if (!event.ctrlKey) event.preventDefault();
  };

  const preventKeyScroll = (event: KeyboardEvent) => {
    if (
      [
        "ArrowDown",
        "ArrowUp",
        "End",
        "Home",
        "PageDown",
        "PageUp",
        " ",
      ].includes(event.key)
    ) {
      event.preventDefault();
    }
  };

  element.addEventListener("wheel", preventWheelScroll, { passive: false });
  element.addEventListener("keydown", preventKeyScroll);

  return () => {
    element.removeEventListener("wheel", preventWheelScroll);
    element.removeEventListener("keydown", preventKeyScroll);
  };
}
