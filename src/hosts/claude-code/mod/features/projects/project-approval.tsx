import { Frame } from "../../layout/frame.tsx";
import { Heading } from "../../layout/page.tsx";
import { ActionCard } from "../../ui/action-card.tsx";
import { Action } from "../../ui/action.tsx";
import { Actions } from "../../ui/actions.tsx";
import { Text } from "../../ui/elements.ts";
import { Failure, Help } from "../../ui/feedback.tsx";
import { view } from "../../ui/view.ts";
import {
  approveProject,
  closeProjectReview,
  type ProjectReview,
} from "./project-review.ts";

/** Ask the user to approve one destination without leaving the open task. */
export function ProjectApproval({ review }: { review: ProjectReview }) {
  const panel = view();
  const { repository, saving, error } = review;

  return (
    <Frame header={<Heading title="Project access" />}>
      <ActionCard title="Allow tasks in this project?">
        <Text>{repository}</Text>
        <Help>
          Approval covers this project and its linked worktrees in all chats.
          Workers keep their own permissions.
        </Help>
        {error ? (
          <Failure>{error}</Failure>
        ) : (
          <Help>After approval, ask Claude to retry.</Help>
        )}
        <Actions>
          <Action
            id="cancel-project"
            label="Cancel"
            disabled={saving}
            onPress={() => closeProjectReview(panel.local, review)}
          />
          <Action
            id="approve-project"
            label={saving ? "Saving…" : "Allow tasks"}
            primary
            disabled={saving || !panel.state.connected}
            onPress={() => approveProject(panel, review)}
          />
        </Actions>
      </ActionCard>
    </Frame>
  );
}
