import { useRef, useState, type SubmitEvent } from "react";
import type { UseFormReturn } from "react-hook-form";

import { generateTaskTitle } from "../../../core/shared/tasks/task-title.ts";
import {
  useController,
  useSnapshot,
} from "../../app/state/controller-context.tsx";
import { DecisionDialog } from "../../shared/dialogs/decision-dialog.tsx";
import { StartReviewCard } from "../projects/start-review-card.tsx";
import { reviewDecision } from "../projects/start-review.ts";
import type { DelegateValues } from "./delegate-values.ts";
import type { StartDecision, StartPrompt } from "./start-task.ts";

interface TaskSubmit {
  form: UseFormReturn<DelegateValues>;
  canSubmit: boolean;
  focusId: string;
  send: (
    values: DelegateValues,
    decision: StartDecision | undefined,
    setPrompt: (next: StartPrompt | undefined) => void,
  ) => Promise<void>;
}

/** Both manual forms keep the review with their draft and resubmit the pinned request on confirmation. */
export function useTaskSubmit({ form, canSubmit, focusId, send }: TaskSubmit) {
  const [prompt, setPrompt] = useState<StartPrompt>();
  const controller = useController();
  const cancel = useRef<HTMLButtonElement>(null);
  const { busy, scopeVersion } = useSnapshot(["busy", "scopeVersion"]);

  function start(
    decision?: StartDecision,
    event?: SubmitEvent<HTMLFormElement>,
  ) {
    void form.handleSubmit((values) => send(values, decision, setPrompt))(
      event,
    );
  }

  function submit(event?: SubmitEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (canSubmit) start(undefined, event);
  }

  if (!prompt || prompt.scope !== scopeVersion) {
    return { submit, reviewDialog: null };
  }

  const { review, request } = prompt;

  const dismiss = () => {
    setPrompt(undefined);
    controller.run(() => controller.newTasks.cancelReview(prompt));
  };

  const choose = (answer: StartDecision["answer"]) => {
    if (answer.action === "cancel") dismiss();
    else start({ ...prompt, answer });
  };

  const reviewDialog = (
    <DecisionDialog
      kind="start-review"
      title={reviewDecision(review).title}
      busy={busy}
      onClose={dismiss}
      initialFocus={cancel}
      finalFocus={() => document.getElementById(focusId)}
    >
      <StartReviewCard
        review={review}
        title={generateTaskTitle(request.description)}
        cancelRef={cancel}
        onAnswer={choose}
      />
    </DecisionDialog>
  );

  return { submit, reviewDialog };
}
