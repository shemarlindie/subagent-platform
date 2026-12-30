import {
  projectTasks,
  revealProject,
} from "../../features/projects/chat-projects.ts";
import { defaultSelection, selectionPatch } from "./selection.ts";
import type { SessionStateStore } from "./session/session-state.ts";
import type { PersistedViewState, Snapshot, Tab, Task } from "./types.ts";

interface TaskSelectionContext {
  snapshot(): Snapshot;
  patch(patch: Partial<Snapshot>): void;
  run(action: () => Promise<unknown>): void;
  refresh(): Promise<void>;
  /** Shares the selected task with the host's model. */
  share: () => Promise<void>;
  /** Drops the view restored from the URL once the user or host chooses a task. */
  forgetRestoredView(): void;
  /** Drops only the URL's task once the user leaves it, keeping its project. */
  forgetRestoredTask(): void;
  /** Whether the panel is wide enough to open a task by default. */
  wide(): boolean;
  /** Follows a tab change, such as by reading the new tab's data. */
  tabShown(): void;
  session: SessionStateStore;
}

/** Decides which task and tab the panel shows, and keeps the user's choices from late reads. */
export class TaskSelection {
  /** Moves on every selection change, so reads for an earlier selection never apply. */
  private selectionGeneration = 0;
  /** Whether the user or host chose the selected task. */
  private explicitSelection = false;
  /** A tab the user chose takes precedence over repeated links to the same task. */
  private tabChanged = false;
  /** A scope or list change needs to share the next settled selection. */
  private reconcileShare = false;

  constructor(private context: TaskSelectionContext) {}

  get generation() {
    return this.selectionGeneration;
  }

  get explicit() {
    return this.explicitSelection && !this.state().browsing;
  }

  private state() {
    return this.context.snapshot();
  }

  /** Shows the narrow list without discarding the mounted task or its reads. */
  showList() {
    if (!this.state().selected) return this.back();
    this.reconcileShare = false;
    this.context.patch({ browsing: true, taskArrival: undefined });
    this.context.run(this.context.share);
  }

  async select(id: string, tab?: Tab) {
    const state = this.state();

    if (state.browsing && state.selected === id && !tab) {
      this.context.patch({ browsing: false });

      return this.context.share();
    }

    this.context.patch(this.chooseTask(id, state.tasks, tab));

    await this.shareAfter(this.context.refresh());
  }

  /** A later selection owns its own host update, even if this read finishes last. */
  async shareAfter(read: Promise<void>) {
    const generation = this.generation;
    await read;

    if (generation === this.generation && !this.state().browsing) {
      await this.context.share();
    }
  }

  /** Selects a task from the current list or a start result, restoring its last tab by default. */
  chooseTask(id: string, tasks: Task[], tab = this.tabOf(id)) {
    this.choose();
    this.context.forgetRestoredView();

    return {
      chatProject: revealProject(this.state().chatProject, tasks, id),
      ...selectionPatch(id, tab),
    };
  }

  back() {
    this.leave(true);
  }

  setTab(tab: Tab) {
    if (tab !== this.state().tab) this.tabChanged = true;
    this.context.patch({ tab });
    this.context.tabShown();
  }

  /** Clears the selection. `browsing` keeps the list from choosing one again. */
  leave(browsing: boolean) {
    this.context.forgetRestoredTask();
    this.reset();

    const state = this.state();
    // Keep the row marked when opening the composer from the narrow list.
    const remember = browsing || state.browsing;

    this.context.patch({
      ...selectionPatch(undefined),
      previousTask: remember
        ? (state.selected ?? state.previousTask)
        : undefined,
      browsing,
      newTask: undefined,
    });

    this.context.run(this.context.share);
  }

  /** Makes reads for the current selection obsolete, such as when the panel closes. */
  invalidate() {
    ++this.selectionGeneration;
  }

  /**
   * Forgets the selection's flags when the scope changes. `share` shares
   * the selection once the next task-list read settles it.
   */
  reset(share = false) {
    this.invalidate();
    this.explicitSelection = false;
    if (this.state().selected) this.tabChanged = false;
    this.reconcileShare = share;
  }

  /** Shares a selection a task-list read changed, so the host sees the same task as the panel. */
  shareIfDue() {
    if (!this.reconcileShare) return;
    this.reconcileShare = false;
    this.context.run(this.context.share);
  }

  /** Keep a listed task and its current tab, otherwise open the default on its own tab. */
  reconcile(
    listed: Task[],
    chatProject: Snapshot["chatProject"],
    restored?: PersistedViewState,
  ) {
    const state = this.state();
    const { selected: current, browsing } = state;
    const tasks = projectTasks(listed, chatProject);

    if (current && tasks.some((task) => task.id === current)) {
      if (current === restored?.selected) this.explicitSelection = true;

      return { selected: current };
    }

    const selected = defaultSelection(tasks, state, this.context.wide());
    if (!current && !selected) return { selected };
    if (current || chatProject !== state.chatProject) this.reset(true);

    return {
      ...selectionPatch(
        selected,
        selected && !this.tabChanged ? this.tabOf(selected) : undefined,
      ),
      browsing,
      previousTask: undefined,
    };
  }

  /**
   * Records a task a host link chose, returning the patch that shows it. Host
   * links respect a tab the user chose after selecting this task.
   */
  chooseFromHost(taskId: string, requestedTab?: string) {
    const state = this.state();

    const preserveCurrentTab = taskId === state.selected && this.tabChanged;

    let tab: Tab;

    if (preserveCurrentTab) {
      tab = state.tab;
    } else if (
      requestedTab === "chat" ||
      requestedTab === "activity" ||
      requestedTab === "details"
    ) {
      tab = requestedTab;
    } else {
      tab = this.tabOf(taskId);
    }

    this.choose(!preserveCurrentTab);

    return { ...selectionPatch(taskId), tab };
  }

  private choose(resetTab = true) {
    this.invalidate();
    this.reconcileShare = false;
    this.explicitSelection = true;
    if (resetTab) this.tabChanged = false;
  }

  private tabOf(id: string) {
    return this.context.session.get("task", id).tab;
  }
}
