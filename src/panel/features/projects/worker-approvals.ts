import type {
  FolderDecision,
  FolderTrust,
  TrustPrompt,
} from "../../../core/shared/projects/folder-trust.ts";
import type {
  ApprovalTurn,
  ApprovalView,
} from "../../../core/shared/projects/project-approval.ts";
import type {
  GroupAnswer,
  ReviewAnswer,
  ReviewGroup,
} from "../../../core/shared/projects/project-review.ts";
import type { ProjectContext } from "./project-actions.ts";
import { reviewServers } from "./start-review.ts";

/** Worker settings and pending starts are shared by the panel and Claude Code. */
export class WorkerApprovals {
  constructor(private context: ProjectContext) {}

  folderTrust(repository: string) {
    return this.context.tool<FolderTrust>("app_read_folder_trust", {
      provider: "codex",
      repository,
    });
  }

  setFolderTrust(
    { repository, version }: FolderTrust,
    choice: FolderDecision["choice"],
  ) {
    return this.context.tool<TrustPrompt>("app_write_folder_trust", {
      provider: "codex",
      repository,
      version,
      choice,
    });
  }

  list() {
    return this.context.tool<ApprovalView[]>("app_list_project_approvals");
  }

  /** A later save must keep the option to stop turns affected by earlier changes. */
  async save(
    { provider, repository, version }: ApprovalView,
    servers: boolean | null,
    previous: ApprovalTurn[],
  ) {
    const { active } = await this.context.tool<{ active: ApprovalTurn[] }>(
      "app_update_project_approval",
      { provider, repository, version, servers },
    );

    this.context.run(() => this.context.refresh());

    if (!active.length) return previous;

    const turns = new Map<string, ApprovalTurn>();
    for (const turn of [...previous, ...active]) turns.set(turn.task_id, turn);

    return [...turns.values()];
  }

  stopTurn({ task_id, turn }: ApprovalTurn) {
    return this.context.tool<{ stopped: boolean }>("app_stop_project_turn", {
      task_id,
      turn,
    });
  }

  /** Keep an opt-out when a group grows or splits. Only the all-conversations list can retire unseen tasks. */
  showReviews(projectReviews?: ReviewGroup[]) {
    const { conversation, reviewServerOptOuts: previous } =
      this.context.snapshot();

    if (!previous?.length) return this.context.patch({ projectReviews });

    const optOuts = new Set(conversation ? previous : []);

    for (const group of projectReviews ?? []) {
      if (reviewServers(group, previous)) continue;
      for (const task of group.tasks) optOuts.add(task.task_id);
    }

    this.context.patch({ projectReviews, reviewServerOptOuts: [...optOuts] });
  }

  setReviewServers(group: ReviewGroup, allow: boolean) {
    const optOuts = new Set(this.context.snapshot().reviewServerOptOuts);

    for (const { task_id } of group.tasks) {
      if (allow) optOuts.delete(task_id);
      else optOuts.add(task_id);
    }

    this.context.patch({ reviewServerOptOuts: [...optOuts] });
  }

  /** Refresh after a conflicting answer too, so an obsolete card disappears. */
  async answerReview(group: ReviewGroup, answer: ReviewAnswer) {
    const { connected, busy } = this.context.snapshot();
    if (!connected || busy || this.context.closed()) return;

    this.context.patch({ busy: true });

    try {
      // Only the requests this card showed can move forward.
      await this.context.tool("app_answer_project_review", {
        ...answer,
        requests: group.tasks.map(({ task_id, request_id }) => ({
          task_id,
          request_id,
        })),
      } satisfies GroupAnswer);
    } finally {
      this.context.invalidateListReads();

      if (!this.context.closed()) {
        this.context.patch({ busy: false });

        await this.context
          .refresh()
          .catch((error) => this.context.report(error));
      }
    }
  }
}
