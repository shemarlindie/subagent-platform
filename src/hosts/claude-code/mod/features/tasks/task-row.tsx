import {
  pinnedPlan,
  planProgress,
} from "../../../../../core/shared/tasks/plan.ts";
import { rowStatus } from "../../../../../core/shared/tasks/task-status.ts";
import { titleCase } from "../../../../../core/shared/text.ts";
import type { Task } from "../../../../../panel/app/state/types.ts";
import { checkoutLabel } from "../../../../../panel/features/projects/selectors.ts";
import { attentionLine } from "../../../../../panel/features/tasks/list/attention-line.ts";
import { taskWorkerIconName } from "../../../../../panel/features/tasks/list/worker-profile-icons.ts";
import { Box, Text } from "../../ui/elements.ts";
import { Icon } from "../../ui/icon.tsx";
import { RowButton } from "../../ui/row-button.tsx";
import { view } from "../../ui/view.ts";
import { TaskTitle } from "./task-dot.tsx";

type TaskRowProps = {
  task: Task;
  /** The open task, or the last one closed, which the list marks. */
  current: boolean;
  /** Its `taskLines`. */
  lines: string[];
};

/**
 * The lines under a task's title: its project and checkout, and what it waits
 * on while it needs attention. List pages count them to know a row's height.
 */
export const taskLines = (task: Task, project?: string) =>
  [
    [project, checkoutLabel(task)].filter(Boolean).join(" · "),
    attentionLine(task),
  ].filter((line): line is string => !!line);

/** How far an open plan has got, such as "3/7", as the Codex panel shows it. */
function planCount(task: Task) {
  const plan = pinnedPlan(task.plan);
  if (!plan) return undefined;
  const { done, total } = planProgress(plan.steps);

  return {
    short: `${done}/${total}`,
    label: `Plan, ${done} of ${total} steps done`,
  };
}

/**
 * A task in the list, which opens it. As in the Codex panel, the dot gives
 * the status.
 */
export function TaskRow({ task, current, lines }: TaskRowProps) {
  const { controller, state } = view();
  const plan = planCount(task);
  const details = lines.map((line) => line.slice(0, 256));
  const { label: status } = rowStatus(task);
  const showIcon = state.panelSettings.row_icons;

  return (
    <RowButton
      id={`task-${task.id}`}
      label={[
        task.title,
        showIcon && titleCase(task.worker_profile),
        task.unread && "Unread",
        !lines.includes(status) && status,
        plan?.label,
        ...details,
      ]
        .filter(Boolean)
        .join(", ")}
      onPress={() => controller.selection.select(task.id)}
    >
      {showIcon && <Icon name={taskWorkerIconName(task.worker_profile)} dim />}
      <Box flexDirection="column" flexGrow={1} flexShrink={1}>
        <TaskTitle task={task} current={current} detail={plan?.short} />
        {details.map((line) => (
          <Text dimColor size="footnote" wrap="truncate-end">
            {line}
          </Text>
        ))}
      </Box>
    </RowButton>
  );
}
