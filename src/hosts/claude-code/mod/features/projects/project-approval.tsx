import { maxPathLength } from "../../../../../core/shared/filesystem/path-limit.ts";
import { errorMessage } from "../../../../../panel/shared/utils/error-message.ts";
import { Frame } from "../../layout/frame.tsx";
import { Heading } from "../../layout/page.tsx";
import type { LocalState } from "../../runtime/local-state.ts";
import type { Panel } from "../../runtime/panel.ts";
import { ActionCard } from "../../ui/action-card.tsx";
import { Action } from "../../ui/action.tsx";
import { Actions } from "../../ui/actions.tsx";
import { Text } from "../../ui/elements.ts";
import { Failure, Help } from "../../ui/feedback.tsx";
import { view } from "../../ui/view.ts";

const REVIEW = "project-review";

type Review = { repository: string; saving?: boolean; error?: string };

export const projectReview = (local: LocalState) => local.get<Review>(REVIEW);

/** Reopen a pending review without letting another request replace its path. */
export async function requestProjectReview(
  { local, host }: Panel,
  path: unknown,
) {
  if (
    typeof path !== "string" ||
    path.length > maxPathLength ||
    !/^(?:\/|[a-z]:[\\/]|\\\\)/i.test(path) ||
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(path) ||
    path.trim() !== path
  ) {
    return { deny: "Use the exact, printable absolute path from start_task." };
  }

  const pending = projectReview(local);
  if (!pending) local.navigate(REVIEW, { repository: path });

  const message = await host.openPane({ focus: false });

  if (pending && pending.repository !== path) {
    return { deny: "Another project is awaiting review in the pane." };
  }

  return {
    result: message + " Wait for the user to approve and ask you to retry.",
  };
}

/** Keep review and saving state out of the task or draft underneath. */
export function ProjectApproval({ review }: { review: Review }) {
  const { controller, local, host, state } = view();
  const { repository, saving, error } = review;

  async function approve() {
    if (projectReview(local) !== review) return;
    const pending = { repository, saving: true };
    local.set(REVIEW, pending);

    try {
      await controller.projects.approveExact(repository);
      if (projectReview(local) !== pending) return;
      local.clear(REVIEW);
      host.notify("Project approved. Ask Claude to retry.");
    } catch (failure) {
      if (projectReview(local) === pending) {
        local.set(REVIEW, { repository, error: errorMessage(failure) });
      }
    }
  }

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
            onPress={() => {
              if (projectReview(local) === review) local.clear(REVIEW);
            }}
          />
          <Action
            id="approve-project"
            label={saving ? "Saving…" : "Allow tasks"}
            primary
            disabled={saving || !state.connected}
            onPress={approve}
          />
        </Actions>
      </ActionCard>
    </Frame>
  );
}
