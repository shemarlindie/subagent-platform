import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";

import { useController } from "../../../app/state/controller-context.tsx";
import { canAnimate } from "../../../shared/components/motion/motion-utils.ts";
import { headerMotion, resizeComposer } from "./inspector-motion.ts";

/**
 * When a task opens straight from the new-task composer, the task header and
 * tabs ease in above Chat while its composer settles from the composer's
 * taller box. The composer's bottom edge stays put throughout.
 */
export function useArrivalMotion(
  view: RefObject<HTMLElement | null>,
  taskId: string | undefined,
  composing = false,
) {
  const { session } = useController();
  const draftHeight = useRef<number | undefined>(undefined);

  const newTaskViewRef = useCallback((element: HTMLDivElement | null) => {
    if (!element) return;

    // Capture the draft before React removes it, including an in-progress resize.
    return () => {
      draftHeight.current = element
        .querySelector<HTMLElement>(".chat-composer-box")
        ?.getBoundingClientRect().height;
    };
  }, []);

  useLayoutEffect(() => {
    const fromDraft = draftHeight.current;
    draftHeight.current = undefined;
    if (composing || !taskId) return;
    const arrival = session.get("task", taskId).composerArrival;
    const from = arrival ?? fromDraft;
    if (from === undefined) return;

    if (arrival !== undefined) {
      session.update("task", taskId, { composerArrival: undefined });
    }

    const element = view.current;
    if (!element || !canAnimate(element)) return;

    const animations = Array.from(
      element.querySelectorAll<HTMLElement>(".task-header, .evidence > .tabs"),
      (node) => headerMotion(node),
    );

    const box = element.querySelector<HTMLElement>(".chat-composer-box");

    if (box) animations.push(resizeComposer(box, from));

    return () => animations.forEach((animation) => animation.cancel());
  }, [session, view, taskId, composing]);

  return newTaskViewRef;
}
