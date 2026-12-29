import { MOTION } from "../../../shared/components/motion/motion-utils.ts";

const timing = { duration: MOTION.slow, easing: MOTION.easing };

/** The header and tabs open and close along the same path. Keep fractional layout heights. */
export function headerMotion(element: HTMLElement, leaving = false) {
  const style = getComputedStyle(element);

  const height = leaving
    ? element.style.height
    : `${element.getBoundingClientRect().height}px`;

  const closed = {
    height: "0px",
    marginTop: "0px",
    marginBottom: "0px",
    opacity: 0,
    overflow: "hidden",
  };

  const open = {
    height,
    marginTop: style.marginTop,
    marginBottom: style.marginBottom,
    opacity: 1,
    overflow: "hidden",
  };

  return leaving
    ? element.animate([open, closed], { ...timing, fill: "forwards" })
    : element.animate([closed, open], timing);
}

/** Keep the composer's bottom edge in place as the two views trade places. */
export function resizeComposer(box: HTMLElement, from: number) {
  return box.animate(
    [
      { height: `${from}px`, overflow: "hidden" },
      { height: `${box.getBoundingClientRect().height}px`, overflow: "hidden" },
    ],
    timing,
  );
}
