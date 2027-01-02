import type { SharedSettings } from "../../../shared/settings/settings-schema.ts";
import {
  type ApprovalDecider,
  type InputAuthority,
  type Start,
  type Task,
} from "../../../shared/tasks/model.ts";

export interface TaskPreparation {
  input: Start;
  explicitEffort: boolean;
  defaults: SharedSettings;
  authority: InputAuthority;
}

/** Native permissions and sessions remain provider-owned; the control plane persists the resolved task. */
export interface ProviderTaskPolicy {
  prepareStart(
    context: TaskPreparation,
  ): Partial<Pick<Task, "provider_options" | "model" | "reasoning_effort">>;
  /** Called only for permissions. Undefined asks the configured decision maker. */
  decideInput(task: Task, tool: string): boolean | undefined;
  parentMayApprove(task: Task): boolean;
  inputKind(tool: string): "question" | "permission";
  validateSession?(task: Task): Promise<void>;
  /**
   * Why a slash command can't run in a task, or undefined when it can.
   * `builtin` is true for the provider's own commands. A name allowed as a
   * built-in runs without checking the provider's command list. An unknown
   * name has no builtin flag. Sends also supply the original message.
   */
  commandRefusal?(
    name: string,
    builtin: boolean | undefined,
    message?: string,
  ): string | undefined;
}

function inputKind(tool: string) {
  return tool === "AskUserQuestion" ? "question" : "permission";
}

/** Native workers forward requests their own permission checks left open. */
export const nativeInputPolicy = { inputKind, decideInput: () => undefined };

/** A parent can take over approvals only when the user has allowed it. */
export function approvalDecider(
  { authority, defaults }: TaskPreparation,
  requested: ApprovalDecider | undefined,
) {
  const saved = defaults.approvals.decider;

  if (
    authority !== "user" &&
    requested === "parent_agent" &&
    saved !== requested
  ) {
    throw new Error("Parent approval requires user authorization in settings.");
  }

  return requested ?? saved;
}
