import type { QueuedMessage } from "../../../../../core/shared/tasks/model.ts";
import type { Task } from "../../../../../panel/features/tasks/types.ts";
import { ActionCard } from "../../ui/action-card.tsx";
import { Action } from "../../ui/action.tsx";
import { Actions } from "../../ui/actions.tsx";
import { Text } from "../../ui/elements.ts";
import { Failure, Help } from "../../ui/feedback.tsx";
import { view } from "../../ui/view.ts";

type UncertainMessageCardProps = { task: Task; message: QueuedMessage };

/** Asks whether to resend a message the worker may have, which holds the queue. */
export function UncertainMessageCard({
  task,
  message,
}: UncertainMessageCardProps) {
  const { controller, local, state } = view();
  const key = `uncertain-message:${message.id}`;
  const error = local.get<string>(key);

  const resolve = async (resend: boolean) => {
    local.set(
      key,
      await controller.taskActions.resolveDelivery(task, message.id, resend),
    );
  };

  return (
    <ActionCard blocking title="Codex may already have received this message">
      <Text maxLines={3}>{message.message}</Text>
      <Help>Sending it again could do the work twice.</Help>
      {error && <Failure>{error}</Failure>}
      <Actions>
        <Action
          id={`${key}-drop`}
          label="Don’t resend"
          disabled={state.busy}
          onPress={() => resolve(false)}
        />
        <Action
          id={`${key}-resend`}
          label="Send again"
          disabled={state.busy}
          onPress={() => resolve(true)}
        />
      </Actions>
    </ActionCard>
  );
}
