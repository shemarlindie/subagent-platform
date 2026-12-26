import { DEFAULT_PAGE } from "../../navigation/pages.ts";
import type { PersistedViewState, Snapshot } from "../types.ts";

/** URL-safe navigation choices, without task content or unsent messages. */
export function persistView(state: Snapshot): PersistedViewState {
  return {
    ...(state.page !== DEFAULT_PAGE ? { page: state.page } : {}),
    ...(state.chatProject === undefined && state.repository
      ? { repository: state.repository }
      : {}),
    ...(state.selected && !state.browsing
      ? { selected: state.selected, tab: state.tab }
      : {}),
    ...(state.newTask ? { composing: true } : {}),
    ...(state.filter ? { filter: state.filter } : {}),
    ...(state.search ? { search: state.search } : {}),
    ...(state.browsing ? { browsing: true } : {}),
  };
}

/**
 * The part of a restored view that still applies once the user leaves its
 * task before the first task list arrives.
 */
export function listView({
  repository,
  filter,
  search,
}: PersistedViewState): PersistedViewState {
  return { repository, filter, search };
}
