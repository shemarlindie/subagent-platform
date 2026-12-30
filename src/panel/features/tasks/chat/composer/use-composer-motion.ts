import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";

import {
  canAnimate,
  MOTION,
} from "../../../../shared/components/motion/motion-utils.ts";
import { useAnimatedHeight } from "../../../../shared/components/motion/use-animated-height.ts";

/** Attachments can disappear before the input unmounts. Measure from the stable bottom edge. */
function position(element: HTMLElement, composer: HTMLElement) {
  const rect = element.getBoundingClientRect();
  if (!rect.width) return;

  const origin = composer.getBoundingClientRect();

  return { x: rect.left - origin.left, y: rect.top - origin.bottom };
}

/** Capture the outgoing control before React removes it, even during a quick reversal. */
function useMovingControl(container: RefObject<HTMLElement | null>) {
  const previous = useRef<ReturnType<typeof position>>(undefined);
  const current = useRef<HTMLElement | null>(null);

  const ref = useCallback(
    (element: HTMLElement | null) => {
      if (!element && current.current && container.current) {
        previous.current = position(current.current, container.current);
      }

      current.current = element;
    },
    [container],
  );

  function move(toggled: boolean, fade = false) {
    // A draft can replace Stop with Send without toggling the composer.
    const from = previous.current;
    previous.current = undefined;
    const element = current.current;
    if (!toggled || !container.current || !canAnimate(element)) return;

    const to = position(element, container.current);
    if (!to) return;

    const frames =
      from && !fade
        ? [
            { transform: `translate(${from.x - to.x}px, ${from.y - to.y}px)` },
            { transform: "none" },
          ]
        : [{ opacity: 0 }, { opacity: 1 }];

    element.animate(frames, { duration: MOTION.base, easing: MOTION.easing });
  }

  return { ref, move };
}

/** Move both controls with the composer's height change, then restore Chat's reading position. */
export function useComposerMotion(collapsed: boolean, onCollapse?: () => void) {
  const container = useRef<HTMLDivElement>(null);
  const wasCollapsed = useRef(collapsed);
  const stop = useMovingControl(container);
  const settings = useMovingControl(container);

  useAnimatedHeight(container, collapsed);

  useLayoutEffect(() => {
    const toggled = wasCollapsed.current !== collapsed;
    wasCollapsed.current = collapsed;

    // Sliding over the queue would put Stop on top of its actions.
    const queue =
      toggled && container.current?.parentElement?.querySelector(".chat-queue");

    stop.move(toggled, Boolean(queue));
    settings.move(toggled);
    if (toggled && collapsed) onCollapse?.();
  });

  return { container, stopRef: stop.ref, settingsRef: settings.ref };
}
