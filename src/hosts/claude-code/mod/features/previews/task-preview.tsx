import type { PreviewTask } from "../../../../../core/shared/tasks/task-previews.ts";
import { errorMessage } from "../../../../../panel/shared/utils/error-message.ts";
import { PANE_TITLE } from "../../runtime/host.ts";
import type { Previews } from "../../runtime/previews.ts";
import { actionPress, IconAction } from "../../ui/action.tsx";
import { Box, Button, Text } from "../../ui/elements.ts";
import { view } from "../../ui/view.ts";
import { TaskDot } from "../tasks/task-dot.tsx";

type TaskPreviewProps = { task: PreviewTask; previews: Previews };

/** Opens its task when pressed anywhere outside the icon buttons. */
export function TaskPreview({ task, previews }: TaskPreviewProps) {
  const { controller, host, showTask } = view();
  const composerPinned = previews.composerPin === task.id;

  return (
    <Box gap="xs" alignItems="center">
      <Box
        flexDirection="column"
        flexGrow={1}
        flexShrink={1}
        width={0}
        marginY={-0.45}
      >
        <Button
          key="open-task"
          plain
          label={[task.title, task.unread && "Unread", task.label]
            .filter(Boolean)
            .join(", ")}
          onPress={actionPress(async () => {
            if (!previews.task(task.id)) return;
            await Promise.all([host.openPane(), showTask(task.id, true)]);
          })}
        >
          <Box flexDirection="column" gap={0.1} paddingX={0.75} paddingY={0.25}>
            <Text size="footnote" dimColor wrap="truncate-end" maxLines={1}>
              {PANE_TITLE}
            </Text>
            <Box
              alignItems="center"
              minWidth={0}
              flexWrap="nowrap"
              columnGap={1}
            >
              <Text weight="semibold" wrap="truncate-end" maxLines={1}>
                {task.title}
              </Text>
              <TaskDot task={task} />
            </Box>
          </Box>
        </Button>
      </Box>
      <Box flexShrink={0} alignItems="center" gap="xs">
        {task.unread && (
          <IconAction
            id="preview-read"
            quiet
            icon="preview"
            label="Mark as read"
            onPress={async () => {
              // The pane may be closed, so its error line can't show a failure.
              await controller.taskActions.unread
                .markRead(task)
                .catch((error: unknown) =>
                  host.notify(
                    `Could not mark the task read. ${errorMessage(error)}`,
                  ),
                );

              // A closed pane stops following changes once no task is working.
              controller.followPreviews(previews);
            }}
          />
        )}
        <IconAction
          id="composer-pin"
          quiet
          icon={composerPinned ? "unpin" : "pin"}
          label={composerPinned ? "Unpin" : "Pin"}
          onPress={() => previews.toggleComposerPin(task.id)}
        />
      </Box>
    </Box>
  );
}

/** Only the transcript needs a card. The composer supplies its own. */
export function HistoryCard(props: TaskPreviewProps) {
  return (
    <Box
      flexDirection="column"
      borderStyle="round"
      borderColor="rgba(0,0,0,0)"
      backgroundColor="rgba(128,128,128,0.12)"
      paddingY={0.85}
      paddingX={0.75}
      marginTop={0.4}
      marginBottom={0.25}
    >
      <TaskPreview {...props} />
    </Box>
  );
}
