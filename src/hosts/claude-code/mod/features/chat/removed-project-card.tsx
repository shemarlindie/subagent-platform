import { composerMode } from "../../../../../panel/features/tasks/chat/chat-model.ts";
import type { Task } from "../../../../../panel/features/tasks/types.ts";
import { errorMessage } from "../../../../../panel/shared/utils/error-message.ts";
import { ActionCard } from "../../ui/action-card.tsx";
import { Action } from "../../ui/action.tsx";
import { Actions } from "../../ui/actions.tsx";
import { Text } from "../../ui/elements.ts";
import { Failure, Help } from "../../ui/feedback.tsx";
import { view } from "../../ui/view.ts";

type RemovedProjectCardProps = { task: Task };

function nextStep(task: Task) {
  if (composerMode(task) === "idle") {
    return "Add it again to continue this task from chat.";
  }

  return task.queue.length
    ? "The current turn can finish, but queued messages won't start until you add the project again."
    : "The current turn can finish. Add the project again to start another.";
}

/** Offers to add the open task's removed project again. */
export function RemovedProjectCard({ task }: RemovedProjectCardProps) {
  const { controller, local } = view();
  const key = `removed-project:${task.id}`;
  const error = local.get<string>(key);

  const add = async () => {
    try {
      await controller.projects.approveExact(task.repository);
      local.set(key, undefined);
    } catch (failure) {
      local.set(key, errorMessage(failure));
    }
  };

  return (
    <ActionCard title="This task's project was removed">
      <Text wrap="truncate-middle">{task.repository}</Text>
      <Help>{nextStep(task)}</Help>
      {error && <Failure>{error}</Failure>}
      <Actions>
        <Action id="add-project-again" label="Add project" onPress={add} />
      </Actions>
    </ActionCard>
  );
}
