import { inputPresentation } from "../../../../../core/shared/providers/input-presentation.ts";
import { pendingQuestions } from "../../../../../panel/app/state/selectors.ts";
import type { Task } from "../../../../../panel/features/tasks/types.ts";
import type { Loaded } from "../../runtime/local-state.ts";
import { ActionCard } from "../../ui/action-card.tsx";
import { Action } from "../../ui/action.tsx";
import { Actions } from "../../ui/actions.tsx";
import { Text } from "../../ui/elements.ts";
import { Failure, Help, Loading } from "../../ui/feedback.tsx";
import { Field } from "../../ui/field.tsx";
import { Notice } from "../../ui/notice.tsx";
import { completeForm, view } from "../../ui/view.ts";
import { FileActions } from "../files/file-actions.tsx";
import { ValueView } from "../files/value-view.tsx";
import { holdAnswer } from "./answered.ts";
import { currentTarget } from "./chat-timeline.ts";
import { QuestionForm } from "./question-form.tsx";

const TOO_LARGE = "This request is too large to display.";

type Request = NonNullable<Task["pending_input"]>;

type RequestProps = {
  task: Task;
  request: Request;
};

/** What the worker wants to run, with the choice to allow it. */
function PermissionRequest({ task, request }: RequestProps) {
  const { controller, requestFile, local, state } = view();
  const presentation = inputPresentation(request);
  const { description, ...fields } = presentation.input ?? request.input;
  const key = `permission:${request.id}`;
  const acceptsMessage = task.provider === "claude";
  const error = local.get<string>(`${key}:error`);
  const hasFields = Object.keys(fields).length > 0;

  const decide = async (approved: boolean) => {
    const current = currentTarget(task);
    if (!current) return;

    const failure = await controller.taskActions.decidePermission(
      current,
      approved,
      acceptsMessage ? local.get(`${key}:message`, "") : undefined,
    );

    if (failure) {
      local.set(`${key}:error`, failure);
    } else {
      holdAnswer(local, request, approved ? "Approved" : "Denied");
      local.clear(`${key}:`);
      await requestFile.clear(request.id);
    }
  };

  const controls = (file?: Loaded<string>) => [
    presentation.formMessage && (
      <Text>
        {presentation.formMessage}
        {presentation.denialStopsTurn &&
          " To continue, ask Claude Code to send a follow-up message."}
      </Text>
    ),
    acceptsMessage && (
      <Field
        id={key}
        placeholder="Message to worker (optional)"
        value={local.get(`${key}:message`, "")}
        rows={2}
        onInput={(value) => local.hold(`${key}:message`, value)}
      />
    ),
    error && <Failure>{error}</Failure>,
    <Actions>
      <Action
        id={`${key}-deny`}
        label="Deny"
        disabled={state.busy || !state.connected}
        onPress={() => decide(false)}
      />
      <Action
        id={`${key}-allow`}
        label={presentation.approveLabel}
        primary
        disabled={state.busy || !state.connected || (file && !file.value)}
        onPress={() => decide(true)}
      />
    </Actions>,
  ];

  const form = completeForm(() => (
    <ActionCard blocking title="Permission request" detail={request.tool}>
      {request.presentation?.description &&
        request.presentation.description !== request.input.description && (
          <Text>{presentation.description}</Text>
        )}
      {typeof description === "string" && <Text>{description}</Text>}
      {hasFields ? (
        <ValueView value={fields} />
      ) : (
        typeof description !== "string" && (
          <Help>No additional details provided.</Help>
        )
      )}
      {controls()}
    </ActionCard>
  ));

  if (form !== undefined) return form;

  // Approval waits until the full request is in a file the user can open.
  const file = requestFile.load(request);

  return (
    <ActionCard blocking warning title={TOO_LARGE} detail={request.tool}>
      <Text>Review the full request before you choose.</Text>
      {file.loading && <Loading label="Saving request…" />}
      {file.value && <FileActions path={file.value} openable />}
      {file.error && <Failure>{file.error}</Failure>}
      {controls(file)}
    </ActionCard>
  );
}

type RequestCardProps = { task: Task };

/**
 * The pending request in full, so the user decides without leaving the desk.
 * Never offer approval or submission with an incomplete drawing.
 */
export function RequestCard({ task }: RequestCardProps) {
  const request = task.pending_input;
  if (!request) return null;
  // Updates to other tasks leave the card and its drafts alone.
  view().form = "request";

  const questions =
    request.kind === "question" ? pendingQuestions(task) : undefined;

  const empty = questions?.length === 0;

  if (!empty) {
    const form = completeForm(() =>
      questions ? (
        <QuestionForm task={task} request={request} questions={questions} />
      ) : (
        <PermissionRequest task={task} request={request} />
      ),
    );

    if (form !== undefined) return form;
  }

  return (
    <Notice
      tone="warning"
      heading={empty ? "This request has no questions." : TOO_LARGE}
      message={
        questions && !empty
          ? "Ask Claude Code to answer the question, or choose Stop to end the turn."
          : "Choose Stop to end the turn."
      }
    />
  );
}
