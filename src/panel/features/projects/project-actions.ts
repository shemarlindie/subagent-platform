import { reviewableProject } from "../../../core/shared/projects/project-access.ts";
import { selectedTask } from "../../app/state/selectors.ts";
import type { Project, Snapshot, Task } from "../../app/state/types.ts";
import type { UndoRecorder } from "../../app/state/undo-history.ts";
import { errorMessage } from "../../shared/utils/error-message.ts";
import { renamedProject, withoutProject } from "./project-list.ts";
import { mutateProject, type ProjectRemoval } from "./project-mutation.ts";
import { projectUndoSteps } from "./project-undo.ts";
import type { ProjectAccessState, Registration } from "./types.ts";

export interface ProjectContext {
  snapshot(): Snapshot;
  closed(): boolean;
  patch(patch: Partial<Snapshot>): void;
  tool<T>(name: string, args?: Record<string, unknown>): Promise<T>;
  refresh(): Promise<void>;
  run(action: () => Promise<unknown>): void;
  report(error: unknown): void;
  invalidateListReads(): void;
}

interface ProjectActionContext extends ProjectContext {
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
  private pendingReview?: ProjectAccessState;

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

      const change =
        name === undefined
          ? this.undoSteps.removal(before, result.grant_revision)
          : this.undoSteps.rename(before, name);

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

  /** Add project previews the path. Advanced task registers it for the open draft. */
  async browse(kind: "project" | "delegate"): Promise<string | undefined> {
    const { dialog, busy, scopeVersion } = this.state();

    if (
      dialog?.kind !== kind ||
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

    // The user can leave Add project while its native picker is open.
    this.patch({ busy: kind === "delegate", formError: "" });

    try {
      const picked = await this.context.tool<{ repository: string | null }>(
        "app_browse_project",
      );

      // Only the original draft can use a result from a picker that outlives its chat.
      if (!picked.repository || !active()) return;

      if (
        kind === "project" ||
        this.state().projects.some(
          (row) => row.inherited && row.repository === picked.repository,
        )
      ) {
        return picked.repository;
      }

      const registered = await this.registerAndList(
        picked.repository,
        "manual",
      );

      return active() ? registered : undefined;
    } catch (error) {
      if (active()) this.patch({ formError: errorMessage(error) });
    } finally {
      if (kind === "delegate") this.patch({ busy: false });
    }

    return undefined;
  }

  /** Refresh the registry after a write and use a newly approved chat folder for New task. */
  private async registerAndList(repository: string, source: "manual" | "task") {
    // A panel view can see the grant and clear the suggestion before our list returns.
    const { scopeVersion: scope, projectCandidate } = this.state();

    const result = await this.context.tool<Registration>(
      "app_register_project",
      {
        repository,
      },
    );

    // A manual grant can be undone even if the following list read fails.
    if (source === "manual") this.recordAddition(result);
    const registered = result.repository;

    // A shared read can predate the registration.
    this.context.invalidateListReads();
    const projects = await this.context.tool<Project[]>("list_projects");
    const added = projects.find((row) => row.repository === registered);
    const state = this.state();

    if (!this.closed() && scope === state.scopeVersion) {
      const chatFolder =
        (state.projectCandidate ?? projectCandidate) === registered &&
        added &&
        !added.missing;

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

    return registered;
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

    await this.registerAndList(repository, "task");
  }

  /** A replay must wait for a registry read started after this launch. */
  reviewOnLaunch(repository: unknown) {
    if (
      this.state().projectAccess ||
      this.pendingReview ||
      !reviewableProject(repository)
    ) {
      return;
    }

    this.pendingReview = { repository, source: "launch" };
    this.context.invalidateListReads();
  }

  cancelPendingReview() {
    this.pendingReview = undefined;
  }

  listReceived(projects: Project[]) {
    const review = this.state().projectAccess ?? this.pendingReview;
    this.cancelPendingReview();

    // A parent grant alone doesn't cover a plain folder inside it.
    const approved =
      review?.source === "launch" &&
      projects.some((row) => row.repository === review.repository);

    this.patch({
      projects,
      projectsLoaded: true,
      projectAccess: approved ? undefined : review,
    });
  }

  dismissAccess(review: ProjectAccessState) {
    if (this.state().projectAccess === review) {
      this.patch({ projectAccess: undefined });
    }
  }

  /** A late response belongs only to the request the user approved. */
  async approveAccess(review: ProjectAccessState) {
    if (this.state().projectAccess !== review || review.saving) return;

    const saving = { ...review, saving: true, error: undefined };
    this.patch({ projectAccess: saving });

    try {
      await this.approveExact(review.repository);
      this.dismissAccess(saving);
    } catch (error) {
      if (this.state().projectAccess === saving) {
        this.patch({
          projectAccess: { ...review, error: errorMessage(error) },
        });
      }
    }
  }

  /** Approve only the displayed path, keeping the current view and task defaults. */
  async approveExact(repository: string) {
    this.context.invalidateListReads();
    let result: Registration;

    try {
      result = await this.context.tool<Registration>("app_register_project", {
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

    this.recordAddition(result);

    await this.context.refresh().catch((error) => this.context.report(error));
  }

  private recordAddition(project: Registration) {
    if (project.grant_revision) {
      this.context.undo.record(
        this.undoSteps.addition(project, project.grant_revision),
      );
    }
  }

  async register(repository: string) {
    const { scopeVersion: scope, dialog } = this.state();
    const forNewTask = dialog?.kind === "project" && dialog.forNewTask;

    let registered: string | undefined;

    await this.context.submit(async () => {
      registered = await this.registerAndList(repository, "manual");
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
