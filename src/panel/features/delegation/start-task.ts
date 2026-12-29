import type {
  ProjectReview,
  ReviewAnswer,
} from "../../../core/shared/projects/project-review.ts";
import { splitModel } from "../../../core/shared/providers/model-provider.ts";
import type { Worker } from "../../app/state/types.ts";
import type { uploadArguments } from "../attachments/draft-file.ts";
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

/** Omit inherited workspace choices so startup can apply the default's fallback. */
export function startTaskArguments(
  values: DelegateValues,
  provider: string,
  workers: Worker[],
  conversation: string | undefined,
) {
  const strategy = values.workspace_strategy;

  // A tagged choice such as claude:default is explicit.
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
    ...(strategy && { workspace_strategy: strategy }),
    conversation_id: conversation ?? null,
    budget: {
      max_cost_usd: values.costMode === "none" ? null : Number(values.cost),
    },
  };
}
