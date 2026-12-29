import type {
  ProjectReview,
  ReviewAnswer,
} from "../../../core/shared/projects/project-review.ts";
import { splitModel } from "../../../core/shared/providers/model-provider.ts";
import type { GitState } from "../../../core/shared/tasks/model.ts";
import type { Worker } from "../../app/state/types.ts";
import type { uploadArguments } from "../attachments/draft-file.ts";
import { runsInPlace } from "../projects/selectors.ts";
import type { DelegateValues } from "./delegate-values.ts";
import { workerFor } from "./delegation.ts";
import { taskPermission } from "./task-permission.ts";

/** Retain the submitted arguments while the user reviews, even across catalog refreshes. */
export interface StartPrompt {
  scope: number;
  request: ReturnType<typeof startTaskArguments> &
    ReturnType<typeof uploadArguments>;
  review: ProjectReview;
}

export interface StartDecision extends StartPrompt {
  answer: ReviewAnswer;
}

/**
 * The `start_task` arguments for a new task's form values and the
 * provider its form placed it on. A project with no commit
 * runs in place, whatever worktree default the form started from.
 */
export function startTaskArguments(
  values: DelegateValues,
  provider: string,
  workers: Worker[],
  conversation: string | undefined,
  git?: GitState,
) {
  const strategy = runsInPlace(git)
    ? "current_repo"
    : values.workspace_strategy;

  // The provider is sent separately. A tagged provider default is still explicit.
  const { model } = splitModel(values.model.trim());
  const worker = workerFor(provider, values.profile, workers);
  const { permissions, value } = taskPermission(worker, values.permission_mode);

  const nativeOptions = permissions
    ? {
        [permissions.permissionOption]: value,
        ...(permissions.approvalDeciderOption
          ? { [permissions.approvalDeciderOption]: values.approval_decider }
          : {}),
        ...(permissions.sandbox
          ? { [permissions.sandbox.option]: values.sandbox === "on" }
          : {}),
      }
    : undefined;

  return {
    ...(nativeOptions
      ? { provider_options: { [provider]: nativeOptions } }
      : {}),
    repository: values.repository,
    description: values.description,
    provider,
    worker_profile: values.profile,
    ...(model && { model }),
    ...(values.reasoning_effort !== "default" && {
      reasoning_effort: values.reasoning_effort,
    }),
    ...(values.speed !== "default" && { speed: values.speed }),
    revision: strategy === "current_repo" ? "HEAD" : values.revision,
    workspace_strategy: strategy,
    conversation_id: conversation ?? null,
    budget: {
      max_cost_usd: values.costMode === "none" ? null : Number(values.cost),
    },
  };
}
