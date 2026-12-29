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
  ReviewAnswer,
  ReviewGroup,
} from "../../../core/shared/projects/project-review.ts";
import type { ProjectContext } from "./project-actions.ts";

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

  setReviewServers(group: ReviewGroup, servers: boolean) {
    this.context.run(() => this.updateReview(group, { servers }));
  }

  answerReview(group: ReviewGroup, answer: ReviewAnswer) {
    return this.updateReview(group, answer);
  }

  /** Refresh the shared choice before allowing another action, even after a conflict. */
  private async updateReview(
    group: ReviewGroup,
    choice: ReviewAnswer | { servers: boolean },
  ) {
    const { connected, busy } = this.context.snapshot();
    if (!connected || busy || this.context.closed()) return;
    this.context.patch({ busy: true });

    try {
      const requests = group.tasks.map(({ task_id, request_id }) => ({
        task_id,
        request_id,
      }));

      if ("action" in choice) {
        await this.context.tool("respond", {
          type: "project_review",
          ...choice,
          requests,
        });
      } else {
        await this.context.tool("app_set_review_servers", {
          requests,
          servers: choice.servers,
        });
      }
    } finally {
      this.context.invalidateListReads();

      if (!this.context.closed()) {
        try {
          await this.context.refresh();
        } catch (error) {
          this.context.report(error);
        } finally {
          this.context.patch({ busy: false });
        }
      }
    }
  }
}
