import type { RenderChildren } from "claude-code";

import { projectRemoved } from "../../../../../panel/features/projects/selectors.ts";
import { spentBudget } from "../../../../../panel/features/tasks/chat/chat-model.ts";
import type { Task } from "../../../../../panel/features/tasks/types.ts";
import { Box, Text } from "../../ui/elements.ts";
import { Help } from "../../ui/feedback.tsx";
import { Icon } from "../../ui/icon.tsx";
import { Marked } from "../../ui/marked.tsx";
import { rowInset } from "../../ui/row-button.tsx";
import { view } from "../../ui/view.ts";
import { requestResult } from "../chat/answered.ts";
import {
  FolderTrustCard,
  needsFolderTrust,
} from "../chat/folder-trust-card.tsx";
import { LimitCard } from "../chat/limit-card.tsx";
import { RequestCard } from "../chat/pending-input.tsx";
import { RemovedProjectCard } from "../chat/removed-project-card.tsx";

/** Scrolls the pane to the section when an action arrives. */
const NEEDS_YOU = "needs-you";

/** The actions the open desk last showed, to notice one arriving. */
const SHOWN = "preview:needs-you:shown";

type DeskAction = {
  id: "request" | "limit" | "project" | "trust";
  card: RenderChildren;
};

/**
 * What only the user can do, blocking actions first. A request exists only
 * during a turn and a limit only after one. Folder trust needs an approved
 * project, so a task has at most two.
 */
function deskActions(task: Task) {
  const { local, state } = view();

  const result = requestResult(
    local,
    task.pending_input?.id,
    state.chat?.task === task.id ? state.chat.items : undefined,
  );

  const spent = spentBudget(task);
  const actions: DeskAction[] = [];

  if (task.pending_input && !result) {
    actions.push({ id: "request", card: <RequestCard task={task} /> });
  }

  if (spent) {
    actions.push({
      id: "limit",
      card: <LimitCard task={task} spent={spent} />,
    });
  }

  if (projectRemoved(view().state, task)) {
    actions.push({ id: "project", card: <RemovedProjectCard task={task} /> });
  }

  if (needsFolderTrust(task)) {
    actions.push({ id: "trust", card: <FolderTrustCard task={task} /> });
  }

  return { actions, result };
}

/**
 * The desk's last section, shown only while something needs the user. Each
 * action has its own card. A new one scrolls into view, without moving focus.
 */
export function NeedsYou({ task }: { task: Task }) {
  const { local } = view();
  const { actions, result } = deskActions(task);
  const ids = actions.map((action) => action.id);
  const shown = local.get<string[]>(SHOWN);
  if (shown && ids.some((id) => !shown.includes(id))) local.reveal(NEEDS_YOU);
  local.hold(SHOWN, ids);

  if (!actions.length && !result) return null;

  return (
    <Box key={NEEDS_YOU} flexDirection="column" gap="sm">
      {result && (
        <Box key="request-result" paddingX={rowInset()}>
          <Marked
            lines
            mark={
              <Icon
                name={result.tone === "error" ? "close" : "done"}
                tone={result.tone}
                dim={!result.tone}
              />
            }
          >
            <Box flexDirection="column" flexShrink={1}>
              <Text weight="medium" maxLines={2}>
                {result.text}
              </Text>
              {result.target && (
                <Text mono size="footnote" maxLines={3}>
                  {result.target}
                </Text>
              )}
            </Box>
          </Marked>
        </Box>
      )}
      {actions.length > 0 && (
        <Box flexDirection="column" gap="xs">
          <Box paddingX={rowInset()}>
            <Help>Needs you</Help>
          </Box>
          {actions.map((action) => (
            <Box key={`needs-you-${action.id}`} flexDirection="column">
              {action.card}
            </Box>
          ))}
        </Box>
      )}
    </Box>
  );
}
