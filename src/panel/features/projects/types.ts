import type { GitState } from "../../../core/shared/tasks/model.ts";

export type Project = {
  repository: string;
  name?: string;
  project?: string;
  checkout_branch?: string;
  missing?: boolean;
  /** Discovered from an approved main checkout, with no separate registration. */
  inherited?: boolean;
  kind: string;
  /** Absent when the service couldn't read the folder. */
  git?: GitState;
  /** The chat's unregistered project, added when a task starts with it. */
  pending?: boolean;
};

/** Only a new registration returns a revision for Undo. */
export type Registration = Project & { grant_revision?: string };

export interface ProjectAccessState {
  repository: string;
  source: "launch" | "start";
  saving?: boolean;
  error?: string;
}
