import type { ReviewGroup } from "../../../../../core/shared/projects/project-review.ts";
import {
  platformOnly,
  serverOffer,
  serverRisk,
  startReview,
} from "../../../../../core/shared/projects/review-summary.ts";
import {
  reviewAnswer,
  reviewCount,
  taskReview,
} from "../../../../../panel/features/projects/start-review.ts";
import { providerName } from "../../../../../panel/features/providers/provider-name.ts";
import type { Task } from "../../../../../panel/features/tasks/types.ts";
import { Page } from "../../layout/page.tsx";
import { ActionCard } from "../../ui/action-card.tsx";
import { Action } from "../../ui/action.tsx";
import { Actions } from "../../ui/actions.tsx";
import { Box, Text } from "../../ui/elements.ts";
import { Empty, Failure, Help } from "../../ui/feedback.tsx";
import { NavRow } from "../../ui/nav-row.tsx";
import { Checkbox } from "../../ui/option.tsx";
import { view } from "../../ui/view.ts";
import { leaveListPage, openListPage } from "../tasks/list-view.ts";

/** The same group is actionable from each listed task and from Needs you. */
function ReviewCard({ group }: { group: ReviewGroup }) {
  const { controller, state } = view();
  const { title, paths, details, primary } = startReview(group);
  const servers = !group.servers_off;
  const disabled = state.busy || !state.connected;

  return (
    <ActionCard
      title={title}
      detail={providerName(group.provider, state.workers)}
      blocking
    >
      <Text mono>{group.repository}</Text>
      {paths.map(([label, value]) => (
        <Help>
          {label} · {value}
        </Help>
      ))}
      <Box flexDirection="column" gap="xs">
        {group.tasks.map((row) => (
          <Box key={row.request_id} flexDirection="column">
            <Text weight="medium">{row.title}</Text>
            {row.workspace && row.workspace !== group.repository && (
              <Help>Worktree · {row.workspace}</Help>
            )}
          </Box>
        ))}
      </Box>
      {details.map((text) => (
        <Help>{text}</Help>
      ))}
      {group.error && <Failure>{group.error}</Failure>}
      {group.offer_servers && (
        <Checkbox
          id={`project-servers-${group.id}`}
          checked={servers}
          label={serverOffer}
          disabled={disabled}
          help={servers ? serverRisk : platformOnly}
          onChange={(next) =>
            controller.workerApprovals.setReviewServers(group, next)
          }
        />
      )}
      <Actions>
        <Action
          id={`cancel-${group.id}`}
          label="Decline"
          quiet
          disabled={disabled}
          onPress={() =>
            controller.workerApprovals.answerReview(group, { action: "cancel" })
          }
        />
        <Action
          id={`start-${group.id}`}
          label={primary}
          primary
          disabled={disabled}
          onPress={() =>
            controller.workerApprovals.answerReview(
              group,
              reviewAnswer(group, servers),
            )
          }
        />
      </Actions>
    </ActionCard>
  );
}

export function TaskReviewCard({ task }: { task: Task }) {
  const group = taskReview(view().state.projectReviews, task);

  return group ? <ReviewCard group={group} /> : null;
}

export function ReviewLink() {
  const count = view().state.projectReviews?.length;

  return count ? (
    <NavRow
      id="project-reviews"
      label="Needs you"
      subtitle={reviewCount(count)}
      onPress={() => openListPage("reviews")}
    />
  ) : null;
}

export function ReviewsPage() {
  const groups = view().state.projectReviews ?? [];

  return (
    <Page title="Needs you" backLabel="Tasks" onBack={leaveListPage}>
      {groups.length ? (
        groups.map((group) => (
          <Box key={group.id} flexDirection="column">
            <ReviewCard group={group} />
          </Box>
        ))
      ) : (
        <Empty>No project decisions left.</Empty>
      )}
    </Page>
  );
}
