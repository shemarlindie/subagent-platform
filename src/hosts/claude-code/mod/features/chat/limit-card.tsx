import {
  budgetNotice,
  higherCostHint,
} from "../../../../../panel/features/tasks/chat/budget-limit.ts";
import type { SpentBudget } from "../../../../../panel/features/tasks/chat/chat-model.ts";
import type { Task } from "../../../../../panel/features/tasks/types.ts";
import { ActionCard } from "../../ui/action-card.tsx";
import { Action } from "../../ui/action.tsx";
import { Actions } from "../../ui/actions.tsx";
import { Box, Text } from "../../ui/elements.ts";
import { Failure, Help } from "../../ui/feedback.tsx";
import { Field } from "../../ui/field.tsx";
import { Labeled } from "../../ui/labeled.tsx";
import { view } from "../../ui/view.ts";

type LimitCardProps = {
  task: Task;
  spent: SpentBudget;
};

/** Raise or remove the cost limit before asking Claude Code to continue. */
export function LimitCard({ task, spent }: LimitCardProps) {
  const { allowed } = spent;
  const { title, detail, usage } = budgetNotice(spent);
  const { controller, local, state } = view();
  const key = `budget:${task.id}:cost`;
  const text = local.get(key, String(allowed));
  const errorKey = `${key}:error`;
  const error = local.get<string>(errorKey);

  const apply = async (limit: number | null) => {
    if (controller.getSnapshot().busy) return;

    if (limit !== null && !(Number.isFinite(limit) && limit > allowed)) {
      local.set(errorKey, higherCostHint(allowed));

      return;
    }

    const failure = await controller.taskActions.applyBudget(task, {
      max_cost_usd: limit,
    });

    local.set(errorKey, failure);
    if (failure) return;
    local.clear(key);
  };

  return (
    <ActionCard blocking title={title} detail={usage}>
      <Text>{detail}</Text>
      <Box flexDirection="column" gap="xs">
        <Labeled label="Cost limit, $">
          <Field
            id={key}
            placeholder={String(allowed)}
            value={text}
            onInput={(value) => local.hold(key, value)}
            onSubmit={(value) => apply(Number(value))}
          />
        </Labeled>
        {error && <Failure>{error}</Failure>}
        <Actions>
          <Action
            id={`${key}-remove`}
            label="Remove limit"
            disabled={state.busy}
            onPress={() => apply(null)}
          />
          <Action
            id={`${key}-apply`}
            label="Raise limit"
            primary
            disabled={state.busy}
            onPress={() => apply(Number(local.get(key, text)))}
          />
        </Actions>
      </Box>
      <Help>Then ask Claude Code to continue.</Help>
    </ActionCard>
  );
}
