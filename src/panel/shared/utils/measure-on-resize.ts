/** Measure now and on each resize until the caller disconnects. */
export function measureOnResize(element: Element, measure: () => void) {
  measure();
  if (typeof ResizeObserver === "undefined") return;
  const observer = new ResizeObserver(measure);
  observer.observe(element);

  return () => observer.disconnect();
}
