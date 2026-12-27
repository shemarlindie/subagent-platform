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
import { selectedTask } from "../../app/state/selectors.ts";
import type { Project, Snapshot, Task } from "../../app/state/types.ts";
import type { UndoRecorder } from "../../app/state/undo-history.ts";
import { errorMessage } from "../../shared/utils/error-message.ts";
import { renamedProject, withoutProject } from "./project-list.ts";
import { mutateProject, type ProjectRemoval } from "./project-mutation.ts";
import { projectUndoSteps } from "./project-undo.ts";
import { reviewServers } from "./start-review.ts";

interface ProjectActionContext {
  snapshot(): Snapshot;
  closed(): boolean;
  patch(patch: Partial<Snapshot>): void;
  tool<T>(name: string, args?: Record<string, unknown>): Promise<T>;
  refresh(): Promise<void>;
  run(action: () => Promise<unknown>): void;
  report(error: unknown): void;
  invalidateListReads(): void;
  /** Forgets a removed project in the current and reload-restored view. */
  clearProjectScope(): void;
  closeDialog(): void;
  /** Submits the open dialog, bound to the scope it opened in. */
  submit(operation: () => Promise<Task | void>): Promise<boolean>;
  changeProject(repository: string): Promise<void>;
  /** Hands a project added from the new-task composer back to it. */
  projectAdded(repository: string): void;
  /** Remembers changes the user can undo. */
  undo: UndoRecorder;
}

/** Adds, renames, removes and picks projects. */
export class ProjectActions {
  private undoSteps;

  constructor(private context: ProjectActionContext) {
    this.undoSteps = projectUndoSteps(context);
  }

  // Calls rather than field reads, since an await can replace the state.
  private state() {
    return this.context.snapshot();
  }

  private closed() {
    return this.context.closed();
  }

  private patch(patch: Partial<Snapshot>) {
    this.context.patch(patch);
  }

  /**
   * Opened from the new-task composer, the added project becomes the
   * composer's choice and the task list keeps its scope.
   */
  add(forNewTask = false) {
    const state = this.state();
    if (state.dialog || state.busy || !state.connected) return;

    this.patch({
      dialog: {
        kind: "project",
        repository: state.projectCandidate,
        forNewTask,
        scope: state.scopeVersion,
      },
      formError: "",
    });
  }

  remove(project: Project) {
    const state = this.state();

    if (
      state.page !== "projects" ||
      state.conversation ||
      state.busy ||
      state.dialog ||
      !state.connected
    ) {
      return;
    }

    this.patch({
      dialog: { kind: "remove-project", project, scope: state.scopeVersion },
      formError: "",
    });
  }

  clearError() {
    const state = this.state();
    if (state.page === "projects" && !state.busy) this.patch({ formError: "" });
  }

  /** Project writes are available globally, including their own removal dialog. */
  private canManage(repository: string, name?: string) {
    const state = this.state();
    const { dialog, scopeVersion } = state;

    const removalDialog =
      dialog?.kind === "remove-project" &&
      name === undefined &&
      dialog.project.repository === repository &&
      dialog.scope === scopeVersion;

    return (
      state.page === "projects" &&
      (!dialog || removalDialog) &&
      !state.conversation &&
      !state.busy &&
      !this.closed()
    );
  }

  /** Renames the project, or removes it when `name` is undefined. */
  async manage(
    repository: string,
    name?: string,
    removal: ProjectRemoval = { deleteTasks: false },
  ): Promise<boolean> {
    const { scopeVersion: scope, dialog, projects } = this.state();

    if (!this.canManage(repository, name)) return false;

    const active = () =>
      !this.closed() &&
      this.state().page === "projects" &&
      scope === this.state().scopeVersion &&
      this.state().dialog === dialog;

    this.context.invalidateListReads();
    this.patch({ busy: true, formError: "" });
    let succeeded = false;
    const before = projects.find((p) => p.repository === repository);

    try {
      const result = await mutateProject(
        this.context,
        repository,
        name,
        removal,
      );

      if (!active()) return false;

      this.patch({
        projects:
          name === undefined
            ? withoutProject(this.state().projects, repository)
            : renamedProject(
                this.state().projects,
                repository,
                result.name ?? name.trim(),
              ),
      });

      succeeded = true;
      if (dialog) this.context.closeDialog();
      const change = this.undoSteps.change(before, name, removal.deleteTasks);
      if (change) this.context.undo.record(change);

      if (name === undefined) {
        this.reconcileRemoval(repository, removal.deleteTasks, projects);
      }
    } catch (error) {
      if (active()) this.patch({ formError: errorMessage(error) });
    } finally {
      this.context.invalidateListReads();

      if (!this.closed()) {
        this.patch({ busy: false });

        if (scope !== this.state().scopeVersion) {
          if (dialog && this.state().dialog === dialog) {
            this.context.closeDialog();
          }

          this.context.run(() => this.context.refresh());
        }
      }
    }

    // Never retry a mutation. Other panels refresh on the change a successful write makes.
    // Cleanup can fail after deleting some tasks; always reconcile that outcome too.
    await this.context.refresh().catch((error) => this.context.report(error));

    return succeeded;
  }

  /** A removed approval or its deleted selected task returns to the global list. */
  private reconcileRemoval(
    repository: string,
    deleteTasks: boolean,
    previous: Project[],
  ) {
    const state = this.state();

    if (
      state.repository === repository ||
      previous.some(
        (row) =>
          row.inherited &&
          row.project === repository &&
          row.repository === state.repository,
      ) ||
      (deleteTasks && selectedTask(state)?.repository === repository)
    ) {
      this.patch({ busy: false });
      this.context.clearProjectScope();
    }
  }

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

  approvals() {
    return this.context.tool<ApprovalView[]>("app_list_project_approvals");
  }

  /** A later save must keep the option to stop turns affected by earlier changes. */
  async saveApproval(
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
    const { conversation, reviewServerOptOuts: previous } = this.state();
    if (!previous?.length) return this.patch({ projectReviews });

    const optOuts = new Set(conversation ? previous : []);

    for (const group of projectReviews ?? []) {
      if (reviewServers(group, previous)) continue;
      for (const task of group.tasks) optOuts.add(task.task_id);
    }

    this.patch({ projectReviews, reviewServerOptOuts: [...optOuts] });
  }

  setReviewServers(group: ReviewGroup, allow: boolean) {
    const optOuts = new Set(this.state().reviewServerOptOuts);

    for (const { task_id } of group.tasks) {
      if (allow) optOuts.delete(task_id);
      else optOuts.add(task_id);
    }

    this.patch({ reviewServerOptOuts: [...optOuts] });
  }

  /** Refresh after a conflicting answer too, so an obsolete card disappears. */
  async answerReview(group: ReviewGroup, answer: ReviewAnswer) {
    const { connected, busy } = this.state();
    if (!connected || busy || this.closed()) return;

    this.patch({ busy: true });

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

      if (!this.closed()) {
        this.patch({ busy: false });

        await this.context
          .refresh()
          .catch((error) => this.context.report(error));
      }
    }
  }

  async browse() {
    return this.context.tool<{ repository: string | null }>(
      "app_browse_project",
    );
  }

  /** Picks and registers a project for the open Advanced task dialog. */
  async browseForTask(): Promise<string | undefined> {
    const { dialog, busy, scopeVersion } = this.state();

    if (
      !dialog ||
      dialog.kind !== "delegate" ||
      busy ||
      this.closed() ||
      dialog.scope !== scopeVersion
    ) {
      return;
    }

    const active = () =>
      !this.closed() &&
      this.state().dialog === dialog &&
      dialog.scope === this.state().scopeVersion;

    this.patch({ busy: true, formError: "" });

    try {
      const picked = await this.browse();
      // A picker can outlive its chat; only the original draft may register its selection.
      if (!picked.repository || !active()) return;

      if (
        this.state().projects.some(
          (row) => row.inherited && row.repository === picked.repository,
        )
      ) {
        return picked.repository;
      }

      const registered = await this.registerAndList(picked.repository);

      return active() ? registered.repository : undefined;
    } catch (error) {
      if (active()) this.patch({ formError: errorMessage(error) });
    } finally {
      this.patch({ busy: false });
    }

    return undefined;
  }

  /** Refresh the registry after a write and use a newly approved chat folder for New task. */
  private async registerAndList(repository: string) {
    const scope = this.state().scopeVersion;

    const { repository: registered } = await this.context.tool<{
      repository: string;
    }>("app_register_project", { repository });

    // A shared read can predate the registration.
    this.context.invalidateListReads();
    const projects = await this.context.tool<Project[]>("list_projects");
    const added = projects.find((row) => row.repository === registered);
    const state = this.state();

    if (!this.closed() && scope === state.scopeVersion) {
      const chatFolder =
        state.projectCandidate === registered && added && !added.missing;

      this.patch({
        projects,
        projectsLoaded: true,
        ...(chatFolder && {
          projectCandidate: undefined,
          projectCandidateAuto: false,
          projectCandidateGit: undefined,
        }),
        ...(chatFolder &&
          state.chatProject !== undefined && {
            repository: registered,
            project: added.project,
            revision: "HEAD",
          }),
      });
    }

    return { repository: registered, added };
  }

  /** Add the chat project the user chose in New task before its task starts. */
  async addChatProjectForTask(repository: string) {
    const state = this.state();

    if (
      !state.projectCandidateAuto ||
      repository !== state.projectCandidate ||
      state.projects.some((project) => project.repository === repository)
    ) {
      return;
    }

    await this.registerAndList(repository);
  }

  /** Approve only the displayed path, keeping the current view and task defaults. */
  async approveExact(repository: string) {
    this.context.invalidateListReads();

    try {
      await this.context.tool("app_register_project", {
        repository,
        exact: true,
      });
    } finally {
      this.context.invalidateListReads();
    }

    if (this.closed()) return;

    if (this.state().projectCandidate === repository) {
      this.patch({ projectCandidate: undefined, projectCandidateAuto: false });
    }

    this.context.undo.record(
      this.undoSteps.addition({ repository, kind: "repository" }),
    );

    await this.context.refresh().catch((error) => this.context.report(error));
  }

  async register(repository: string) {
    const { scopeVersion: scope, dialog } = this.state();
    const forNewTask = dialog?.kind === "project" && dialog.forNewTask;

    let registered: string | undefined;

    await this.context.submit(async () => {
      const result = await this.registerAndList(repository);
      registered = result.repository;

      if (result.added) {
        this.context.undo.record(this.undoSteps.addition(result.added));
      }
    });

    if (
      registered &&
      !this.closed() &&
      scope === this.state().scopeVersion &&
      !this.state().dialog
    ) {
      if (forNewTask && this.state().newTask) {
        this.context.projectAdded(registered);
      } else if (this.state().page === "tasks") {
        await this.context.changeProject(registered);
      }
    }
  }
}
