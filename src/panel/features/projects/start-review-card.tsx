import { Dialog } from "@base-ui/react/dialog";
import {
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type Ref,
} from "react";

import type {
  ProjectReview,
  ReviewAnswer,
  ReviewGroup,
} from "../../../core/shared/projects/project-review.ts";
import {
  useController,
  useSnapshot,
} from "../../app/state/controller-context.tsx";
import { Button } from "../../shared/components/button/button.tsx";
import { Checkbox } from "../../shared/components/checkbox/checkbox.tsx";
import { Notice } from "../../shared/components/notice/notice.tsx";
import { errorMessage } from "../../shared/utils/error-message.ts";
import { providerName } from "../providers/provider-name.ts";
import { StructuredValue } from "../tasks/shared/structured-value.tsx";
import {
  platformOnly,
  reviewAnswer,
  reviewServers,
  serverOffer,
  serverRisk,
  startReview,
} from "./start-review.ts";

type StartReviewProps =
  | {
      review: ProjectReview;
      title: string;
      cancelRef: Ref<HTMLButtonElement>;
      servers: boolean;
      onServersChange: (allow: boolean) => void;
      onAnswer: (answer: ReviewAnswer) => void;
    }
  | { review: ReviewGroup; inChat?: boolean };

function taskSummary(props: StartReviewProps, provider: string) {
  const { review } = props;
  const manual = "onAnswer" in props;

  const tasks = manual
    ? [{ title: props.title, workspace: review.workspace }]
    : props.review.tasks;

  const metadata =
    tasks.length > 1 ? `${provider} · ${tasks.length} tasks` : provider;

  const worktree = (workspace?: string) =>
    workspace !== review.repository ? workspace : undefined;

  const single = tasks.length === 1 ? tasks[0] : undefined;

  const taskFields = single
    ? {
        task: !manual && props.inChat ? undefined : single.title,
        worktree: worktree(single.workspace),
      }
    : {
        tasks: tasks.map(({ title, workspace }) =>
          worktree(workspace) ? { task: title, worktree: workspace } : title,
        ),
      };

  return { metadata, taskFields };
}

/** Manual starts keep the draft in their form. Delegated starts share a persisted group. */
export function StartReviewCard(props: StartReviewProps) {
  const controller = useController();

  const { workers, busy, connected, reviewServerOptOuts } = useSnapshot([
    "workers",
    "busy",
    "connected",
    "reviewServerOptOuts",
  ]);

  const [error, setError] = useState<string>();
  const alert = useRef<HTMLDivElement>(null);

  // Submitting disables the focused button. The failure may be outside the visible part of a long card.
  useLayoutEffect(() => {
    if (error) alert.current?.focus();
  }, [error]);

  const { review } = props;
  const { title, paths, details, primary } = startReview(review);
  const disabled = busy || !connected;
  const manual = "onAnswer" in props;

  const servers = manual
    ? props.servers
    : reviewServers(props.review, reviewServerOptOuts);

  const provider = providerName(review.provider, workers);

  const { metadata, taskFields } = taskSummary(props, provider);

  async function answer(event: MouseEvent, choice: ReviewAnswer) {
    // A double-click can land on the next review at the same position.
    if (event.detail > 1) return;

    if (manual) return props.onAnswer(choice);
    setError(undefined);

    try {
      await controller.workerApprovals.answerReview(props.review, choice);
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }

  const offer = review.offer_servers && (
    <label className="project-servers">
      <Checkbox
        checked={servers}
        disabled={disabled}
        onCheckedChange={
          manual
            ? props.onServersChange
            : (value) =>
                controller.workerApprovals.setReviewServers(props.review, value)
        }
      />
      <span>
        {serverOffer}
        <span className="form-note">
          <span aria-hidden={!servers}>{serverRisk}</span>
          <span aria-hidden={servers}>{platformOnly}</span>
        </span>
      </span>
    </label>
  );

  const fields = (
    <>
      {(error || review.error) && (
        <div className="form-error" role="alert" tabIndex={-1} ref={alert}>
          {error || review.error}
        </div>
      )}
      <div className={manual ? "permission-details" : "review-details"}>
        <StructuredValue
          value={{
            worker: manual ? provider : undefined,
            repository: review.repository,
            ...Object.fromEntries(paths),
            ...taskFields,
          }}
        />
      </div>
    </>
  );

  const actions = (
    <>
      <Button
        className={manual ? undefined : "card-action"}
        ref={manual ? props.cancelRef : undefined}
        disabled={manual ? busy : disabled}
        onClick={(event) => void answer(event, { action: "cancel" })}
      >
        {manual ? "Cancel" : "Decline"}
      </Button>
      <Button
        className={manual ? undefined : "card-action"}
        variant="primary"
        disabled={disabled}
        onClick={(event) => void answer(event, reviewAnswer(review, servers))}
      >
        {primary}
      </Button>
    </>
  );

  if (manual) {
    return (
      <>
        <div key={review.id} className="decision-body scroll-fade" tabIndex={0}>
          {details.length > 0 && (
            <Dialog.Description>{details.join(" ")}</Dialog.Description>
          )}
          {fields}
        </div>
        <footer>
          {offer}
          {actions}
        </footer>
      </>
    );
  }

  if (!props.inChat) {
    return (
      <section className="project-review" aria-label={title}>
        <div className="review-content scroll-fade" tabIndex={0}>
          <div className="stack-heading">
            <h3 className="stack-title">{title}</h3>
            <span className="stack-hint">{metadata}</span>
          </div>
          {details.length > 0 && <div>{details.join(" ")}</div>}
          {fields}
        </div>
        <div className="notice-actions">
          {offer}
          {actions}
        </div>
      </section>
    );
  }

  return (
    <Notice
      role="region"
      aria-label={title}
      tone="plain"
      icon="shield-check"
      heading={title}
      metadata={metadata}
      message={details.join(" ")}
      actions={actions}
    >
      {fields}
      {offer}
    </Notice>
  );
}
