import {
  budgetNotice,
  costLimitError,
} from "../../../../../panel/features/tasks/chat/budget-limit.ts";
import type { SpentBudget } from "../../../../../panel/features/tasks/chat/chat-model.ts";
import type { Task } from "../../../../../panel/features/tasks/types.ts";
import { ActionCard } from "../../ui/action-card.tsx";
import { Action } from "../../ui/action.tsx";
import { Actions } from "../../ui/actions.tsx";
import { Text } from "../../ui/elements.ts";
import { Failure, Help } from "../../ui/feedback.tsx";
import { Field } from "../../ui/field.tsx";
import { Labeled } from "../../ui/labeled.tsx";
import { view } from "../../ui/view.ts";

type LimitCardProps = {
  task: Task;
  spent: SpentBudget;
};

export function LimitCard({ task, spent }: LimitCardProps) {
  const { allowed } = spent;
  const { title, detail, usage } = budgetNotice(spent);
  const { controller, local, state } = view();
  const id = `budget:${task.id}:cost`;
  const key = `${id}:${allowed}`;
  const text = local.get(key, String(allowed));
  const errorKey = `${key}:error`;
  const error = local.get<string>(errorKey);

  const apply = async (limit: number | null) => {
    if (controller.getSnapshot().busy) return;

    const failure =
      costLimitError(spent, limit) ??
      (await controller.taskActions.applyCostLimit(task, limit));

    if (failure) local.set(errorKey, failure);
    else local.clear(id);
  };

  return (
    <ActionCard blocking title={title} detail={usage}>
      <Text>{detail}</Text>
      <Labeled label="Cost limit, $">
        <Field
          id={key}
          placeholder={String(allowed)}
          value={text}
          onInput={(value) => {
            local.hold(key, value);
            if (error) local.clear(errorKey);
          }}
          onSubmit={(value) => apply(Number(value))}
        />
        <Actions>
          <Action
            id={`${id}-remove`}
            label="Remove limit"
            disabled={state.busy}
            onPress={() => apply(null)}
          />
          <Action
            id={`${id}-apply`}
            label="Raise limit"
            primary
            disabled={state.busy}
            onPress={() => apply(Number(local.get(key, text)))}
          />
        </Actions>
      </Labeled>
      {error && <Failure>{error}</Failure>}
      <Help>Then ask Claude Code to continue.</Help>
    </ActionCard>
  );
}
