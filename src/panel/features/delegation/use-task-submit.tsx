import { useRef, useState, type SubmitEvent } from "react";
import type { UseFormReturn } from "react-hook-form";

import { reviewDecision } from "../../../core/shared/projects/review-summary.ts";
import { generateTaskTitle } from "../../../core/shared/tasks/task-title.ts";
import {
  useController,
  useSnapshot,
} from "../../app/state/controller-context.tsx";
import type { DelegateDialog, NewTaskState } from "../../app/state/types.ts";
import { DecisionDialog } from "../../shared/dialogs/decision-dialog.tsx";
import { StartReviewCard } from "../projects/start-review-card.tsx";
import type { DelegateValues } from "./delegate-values.ts";
import type { StartDecision, StartPrompt } from "./start-task.ts";

interface TaskSubmit {
  draft: DelegateDialog | NewTaskState;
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
export function useTaskSubmit({
  draft,
  form,
  canSubmit,
  focusId,
  send,
}: TaskSubmit) {
  const prompt = draft.startPrompt;
  // A project access prompt can replace the settings card mid-draft.
  const [optOut, setOptOut] = useState<string>();
  const controller = useController();
  const cancel = useRef<HTMLButtonElement>(null);
  const { busy, scopeVersion } = useSnapshot(["busy", "scopeVersion"]);

  const setPrompt = (next?: StartPrompt) =>
    controller.newTasks.setPrompt(draft.request, next);

  function submit(event?: SubmitEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!canSubmit) return;

    void form.handleSubmit((values) => send(values, undefined, setPrompt))(
      event,
    );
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
    if (answer.action === "cancel") return dismiss();

    // The service rechecks the pinned start. A newer catalog can invalidate the hidden form.
    void send(form.getValues(), { ...prompt, answer }, setPrompt);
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
        servers={optOut !== review.repository}
        onServersChange={(allow) =>
          setOptOut(allow ? undefined : review.repository)
        }
        onAnswer={choose}
      />
    </DecisionDialog>
  );

  return { submit, reviewDialog };
}
