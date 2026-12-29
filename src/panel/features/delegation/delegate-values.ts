/** The New Task form's values, shared by its field components. */
export type DelegateValues = {
  /** The worker whose permission mode and sandbox the draft holds. */
  permission_provider?: string;
  permission_mode: string;
  approval_decider: string;
  /** Whether the task's Bash runs in the provider's sandbox. */
  sandbox: "on" | "off";
  repository: string;
  description: string;
  /** The worker profile. The provider follows from the model. */
  profile: string;
  model: string;
  reasoning_effort: string;
  /** A speed ID, or `default`. */
  speed: string;
  revision: string;
  /** An empty value follows the saved workspace until the user makes a choice. */
  workspace_strategy: "" | "worktree" | "current_repo";
  costMode: string;
  cost: number | "";
};

/** Placeholder for a select whose value is still waiting on settings or workers. */
export function pendingPlaceholder(loading: boolean) {
  return loading ? "Loading…" : "Unavailable";
}
