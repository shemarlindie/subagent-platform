import type {
  ChangeCounts,
  ChangeList,
  ChangeScope,
  ListedChange,
} from "../../../core/shared/changes/changes.ts";

export type { ChangeCounts, ChangeList, ChangeScope, ListedChange };

/** The selected task's change list, read while the Changes tab is open. */
export type ChangesState = {
  task: string;
  scope: ChangeScope;
  /** The task's status and turn when read; either changing reloads them. */
  key: string;
  loading: boolean;
  /** Kept during a same-scope reload and after failure. */
  data?: ChangeList;
  error?: string;
};

/** The selected task's change totals, for its tab count and Details. */
export type ChangeCountsState = {
  task: string;
  /** The task's status and turn when read; either changing reloads them. */
  key: string;
  loading: boolean;
  data?: ChangeCounts;
  error?: string;
};
