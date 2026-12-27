import type { ChatChild } from "../../../../../core/shared/tasks/conversation/child-chat.ts";
import {
  activeParentTurn,
  childSummary,
} from "../../../../../panel/features/tasks/chat/timeline/child-turns.ts";
import { childHistoryMarker } from "../../../../../panel/features/tasks/shared/child-agent-icons.ts";
import type { Task } from "../../../../../panel/features/tasks/types.ts";
import { Box, Text } from "../../ui/elements.ts";
import { Help } from "../../ui/feedback.tsx";
import { Icon } from "../../ui/icon.tsx";
import { Marked } from "../../ui/marked.tsx";
import { NavRow } from "../../ui/nav-row.tsx";
import { oneLine } from "../../ui/text.ts";
import { WorkerMarkdown } from "../files/worker-markdown.tsx";
import { inspect } from "../inspector/preview.ts";

export function ChildRows({ child }: { child: ChatChild }) {
  if (!child.rows.length) return <Help>No recorded activity.</Help>;

  return (
    <Box flexDirection="column" gap="sm">
      {child.rows.map((row, index) => {
        const marker = childHistoryMarker(row, child.rows[index - 1]);

        const mark = marker && (
          <Icon
            name={marker.name}
            alt={marker.label}
            {...(row.outcome === "failed" ? { tone: "error" } : { dim: true })}
          />
        );

        return (
          <Marked lines mark={mark}>
            {row.kind === "tool" ? (
              <Text color={row.failed ? "error" : undefined}>
                {row.failed && "Failed "}
                {row.text}
              </Text>
            ) : (
              <WorkerMarkdown text={row.text} />
            )}
          </Marked>
        );
      })}
    </Box>
  );
}

export function ChildCard({ task, child }: { task: Task; child: ChatChild }) {
  const live = child.turn === activeParentTurn(task);
  const { icon, status, preview } = childSummary(child, live);

  return (
    <NavRow
      id={`child:${child.id}`}
      icon={icon}
      label={child.name}
      detail={status}
      subtitle={preview && oneLine(preview)}
      onPress={() => inspect(child)}
    />
  );
}
