import { Dialog } from "@base-ui/react/dialog";
import { useRef } from "react";

import { useController } from "../../app/state/controller-context.tsx";
import { StartReviewCard } from "../projects/start-review-card.tsx";
import { startReview } from "../projects/start-review.ts";
import type { StartDecision, StartPrompt } from "./start-task.ts";

interface StartReviewDialogProps {
  prompt?: StartPrompt;
  busy: boolean;
  onChoose: (decision: StartDecision) => void;
  onCancel: () => void;
  restoreFocus: () => HTMLElement | null;
}

/** A manual review belongs to the draft. Dismissing it never advances the task. */
export function StartReviewDialog({
  prompt,
  busy,
  onChoose,
  onCancel,
  restoreFocus,
}: StartReviewDialogProps) {
  const controller = useController();
  const cancel = useRef<HTMLButtonElement>(null);
  if (!prompt) return null;
  const { review, request } = prompt;

  const dismiss = () => {
    if (busy) return;
    onCancel();
    controller.run(() => controller.newTasks.cancelReview(prompt));
  };

  const choose = (answer: StartDecision["answer"]) => {
    if (answer.action === "cancel") dismiss();
    else onChoose({ ...prompt, answer });
  };

  return (
    <Dialog.Root
      open
      disablePointerDismissal
      onOpenChange={(open) => !open && dismiss()}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-overlay review-overlay" />
        <Dialog.Popup
          className="dialog review-dialog"
          initialFocus={cancel}
          finalFocus={restoreFocus}
        >
          <Dialog.Title>{startReview(review).title}</Dialog.Title>
          <StartReviewCard
            key={review.id}
            review={review}
            title={String(request.description).split("\n")[0]}
            cancelRef={cancel}
            onAnswer={choose}
          />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
