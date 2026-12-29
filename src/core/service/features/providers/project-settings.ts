import type {
  ApprovalView,
  ProjectApproval,
} from "../../../shared/projects/project-approval.ts";
import type {
  ProjectReview,
  ProjectScope,
} from "../../../shared/projects/project-review.ts";
import type { ProviderReadiness } from "../../../shared/providers/types.ts";
import type { SharedSettings } from "../../../shared/settings/settings-schema.ts";
import type { Task } from "../../../shared/tasks/model.ts";

export interface ProjectContext {
  repository: string;
  /** Verified main checkout for shared local approvals. */
  main?: string;
  settings: unknown;
  approval?: ProjectApproval;
  /** A managed worktree. A commit means Git has yet to materialize it. */
  workspace?: string;
  commit?: string;
}

export type ProjectInspection = Omit<
  ProjectScope,
  "identity" | "opening" | "checkout" | "approval_id"
> & {
  review?: Extract<ProjectReview["kind"], "allow" | "trust" | "restricted">;
  /** A compare-and-set token for a native trust write. Other folders can change it. */
  trustVersion?: string;
  integrations?: boolean;
  settings_off?: boolean;
  offer_servers?: boolean;
};

/** Read only safe configuration here. Discovery and credential checks come after review. */
export interface ProviderProjectSettings {
  /** Workers with local approvals report which global switch pauses those choices. */
  localApprovalPause?(settings: unknown): ApprovalView["paused"];
  /** A permitted model read can run outside the checkout without changing its result. */
  independentModels?(settings: SharedSettings): boolean;
  /** Account observations invalidate display data without exposing identifiers. */
  watchAccount?(changed: (repository?: string) => void): void;
  installation?(refresh: boolean): Promise<ProviderReadiness>;
  inspect(context: ProjectContext): Promise<ProjectInspection>;
  apply(task: Task, scope: ProjectScope): void;
  /** Use the same project layers for preflight discovery and execution. */
  discovery?(defaults: SharedSettings, scope: ProjectScope): SharedSettings;
  clear(): void;
}
