/** Block wheel and keyboard scrolling during loading while allowing browser zoom. */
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
