import { Dialog } from "@base-ui/react/dialog";
import { useState, type Ref } from "react";

import type {
  ProjectReview,
  ReviewAnswer,
  ReviewGroup,
} from "../../../core/shared/projects/project-review.ts";
import {
  useController,
  useSnapshot,
} from "../../app/state/controller-context.tsx";
import type { Task } from "../../app/state/types.ts";
import { Button } from "../../shared/components/button/button.tsx";
import { Checkbox } from "../../shared/components/checkbox/checkbox.tsx";
import { errorMessage } from "../../shared/utils/error-message.ts";
import { providerName } from "../providers/provider-name.ts";
import {
  groupAnswer,
  platformOnly,
  reviewAnswer,
  serverOffer,
  serverRisk,
  startReview,
  taskReview,
} from "./start-review.ts";

type StartReviewProps =
  | {
      review: ProjectReview;
      title?: string;
      cancelRef: Ref<HTMLButtonElement>;
      onAnswer: (answer: ReviewAnswer) => void;
    }
  | { review: ReviewGroup };

/** Manual starts keep the draft in their form. Delegated starts share a persisted group. */
export function StartReviewCard(props: StartReviewProps) {
  const controller = useController();

  const { workers, busy, connected } = useSnapshot([
    "workers",
    "busy",
    "connected",
  ]);

  const [servers, setServers] = useState(true);
  const [error, setError] = useState<string>();
  const { review } = props;
  const { title, details, primary } = startReview(review);
  const disabled = busy || !connected;
  const manual = "onAnswer" in props;

  async function answer(cancel: boolean) {
    const decision = reviewAnswer(review, servers, cancel);
    if ("onAnswer" in props) return props.onAnswer(decision);
    setError(undefined);

    try {
      await controller.projects.answerReview(
        groupAnswer(props.review, decision),
      );
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }

  return (
    <section className="start-review" aria-label={title}>
      <div className="review-heading">
        {!manual && <h3>{title}</h3>}
        <span>{providerName(review.provider, workers)}</span>
      </div>
      <code>{review.repository}</code>
      {review.source !== review.repository && (
        <p>
          Settings source · <code>{review.source}</code>
        </p>
      )}
      {review.home && (
        <p>
          Codex home · <code>{review.home}</code>
        </p>
      )}
      {review.revision && (
        <p>
          Revision · <code>{review.revision}</code>
        </p>
      )}
      {manual ? (
        <div>
          <strong>{props.title}</strong>
          {review.workspace && review.workspace !== review.repository && (
            <p>
              Worktree · <code>{review.workspace}</code>
            </p>
          )}
        </div>
      ) : (
        <ul>
          {props.review.tasks.map((task) => (
            <li key={task.request_id}>
              <strong>{task.title}</strong>
              {task.workspace && task.workspace !== review.repository && (
                <p>
                  Worktree · <code>{task.workspace}</code>
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      {manual ? (
        <Dialog.Description>{details.join(" ")}</Dialog.Description>
      ) : (
        details.map((detail) => <p key={detail}>{detail}</p>)
      )}
      {review.offer_servers && (
        <label className="review-servers">
          <Checkbox
            checked={servers}
            disabled={disabled}
            onCheckedChange={setServers}
          />
          <span>
            {serverOffer}
            <span>{servers ? serverRisk : platformOnly}</span>
          </span>
        </label>
      )}
      {(error || review.error) && (
        <p className="form-error" role="alert">
          {error || review.error}
        </p>
      )}
      <div className="review-actions">
        <Button
          ref={manual ? props.cancelRef : undefined}
          disabled={manual ? busy : disabled}
          onClick={() => void answer(true)}
        >
          Cancel
        </Button>
        <Button
          variant="primary"
          disabled={disabled}
          onClick={() => void answer(false)}
        >
          {primary}
        </Button>
      </div>
    </section>
  );
}

export function TaskReview({ task }: { task: Task }) {
  const group = useSnapshot((state) => taskReview(state.projectReviews, task));

  if (task.project_cancelled) {
    return (
      <div className="chat-working" role="status">
        Start cancelled
      </div>
    );
  }

  return group ? <StartReviewCard key={group.id} review={group} /> : null;
}
