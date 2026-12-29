import type { SharedSettings } from "../../../shared/settings/settings-schema.ts";
import {
  approvalRank,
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
  ): Partial<
    Pick<
      Task,
      "provider_options" | "approval_mode" | "model" | "reasoning_effort"
    >
  >;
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

/** Whole-execution approval policy for providers without native per-tool permission handling. */
export const executionTaskPolicy: ProviderTaskPolicy = {
  inputKind,
  prepareStart({ input, defaults, authority }) {
    if (Object.keys(input.provider_options?.[input.provider] ?? {}).length) {
      throw new Error("Provider does not accept task options");
    }

    const saved = defaults.approvals.execution_mode;
    const approval_mode = input.approval_mode ?? saved;

    if (
      authority !== "user" &&
      approvalRank[approval_mode] > approvalRank[saved]
    ) {
      throw new Error("Task approval mode exceeds the user-approved default");
    }

    return { approval_mode };
  },
  decideInput(task) {
    if (task.approval_mode === "auto_approve") return true;
    if (task.approval_mode === "deny") return false;

    return undefined;
  },
  parentMayApprove: (task) => task.approval_mode === "parent_agent",
};
