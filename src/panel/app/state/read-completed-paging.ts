import { showsReadCompleted } from "./selectors.ts";
import { unloadedCounts, type ListArgs } from "./task-list-read.ts";
import type { Snapshot, TaskList } from "./types.ts";

/** How long typing in the search box pauses before the list reads its matches. */
const SEARCH_READ_DELAY_MS = 250;

interface ReadCompletedPagingContext {
  snapshot(): Snapshot;
  closed(): boolean;
  patch(patch: Partial<Snapshot>): void;
  /** Reads the panel's view again. */
  refresh(): void;
}

/**
 * Decides when the list reads read completed tasks again: for a filter that
 * shows ones it left out, for the next page, and for a search once typing
 * pauses.
 */
export class ReadCompletedPaging {
  private searchTimer?: ReturnType<typeof setTimeout>;
  /** Whether the last list read paged read completed tasks or left them out. */
  private listed?: "page" | "none";

  constructor(private context: ReadCompletedPagingContext) {}

  /** A filter that skips completed tasks keeps the loaded pages for when it changes back. */
  accept(args: ListArgs, list: TaskList): Partial<Snapshot> {
    this.listed = args.read_completed;
    const readCompleted = unloadedCounts(list.read_completed);
    if (args.read_completed === "none") return { readCompleted };

    return {
      readCompleted,
      readCompletedPages: {
        search: args.search ?? "",
        matching: list.read_completed_matching,
        through: list.read_completed_through,
      },
    };
  }

  /** Start the new scope on the first page of its search. */
  reset(search: string): Partial<Snapshot> {
    this.listed = undefined;

    return { readCompleted: undefined, readCompletedPages: { search } };
  }

  /** Sends the search box's text to the list read once typing pauses, or at once when cleared. */
  searchChanged() {
    clearTimeout(this.searchTimer);

    if (this.context.snapshot().search) {
      this.searchTimer = setTimeout(() => this.search(), SEARCH_READ_DELAY_MS);
    } else {
      this.search();
    }
  }

  /** Sends the search box's text to the list read, which pages its matches from the first. */
  search() {
    const { search, readCompleted, readCompletedPages } =
      this.context.snapshot();

    if (this.context.closed() || readCompletedPages.search === search) return;
    this.context.patch({ readCompletedPages: { search } });

    // A list that left nothing out already holds every match.
    if (readCompleted || readCompletedPages.search) this.context.refresh();
  }

  /** Loads the next page of a project's read completed tasks. */
  showMore(project: string) {
    const pages = this.context.snapshot().readCompletedPages;
    if (pages.loading) return;
    this.context.patch({ readCompletedPages: { ...pages, loading: project } });
    this.context.refresh();
  }

  /** Reads the list again when it now shows read completed tasks it left out. */
  loadShown() {
    const state = this.context.snapshot();

    if (
      state.readCompleted &&
      this.listed !== "page" &&
      showsReadCompleted(state)
    ) {
      this.context.refresh();
    }
  }

  dispose() {
    clearTimeout(this.searchTimer);
  }
}
