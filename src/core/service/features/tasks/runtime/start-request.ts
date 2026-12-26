import type { ModelChoice } from "../../../../shared/providers/types.ts";
import type { SharedSettings } from "../../../../shared/settings/settings-schema.ts";
import {
  readOnlyRole,
  type Start,
  type Task,
} from "../../../../shared/tasks/model.ts";
import { logEvent } from "../../../platform/logging/logger.ts";
import type { Provider } from "../../providers/types.ts";
import { gitState, WORKTREE_NEEDS_GIT } from "../../workspaces/git.ts";
import { validateBudgets } from "./budget.ts";
import {
  checkStartPolicy,
  modelRejectingEffort,
  speedRejection,
} from "./policy-check.ts";
import { generateTaskTitle } from "./task-title.ts";

/** Validate user and agent choices without asking a worker to start. */
export function prepareRequest(
  provider: Provider,
  input: Start,
  defaults: SharedSettings,
  authority: Task["created_by"],
) {
  const description = input.description.trim();
  if (!description) throw new Error("Task description is required");

  if (
    input.workspace_strategy === "current_repo" &&
    input.revision !== "HEAD"
  ) {
    throw new Error("Project folder workspace requires revision HEAD");
  }

  validateBudgets(provider, input);

  const instructions =
    defaults.profiles[input.worker_profile].instructions.trim();

  return {
    // Only a deferred start needs a safe, validated task to display before discovery.
    ...(provider.projectSettings &&
      provider.taskPolicy.prepareStart({ input, defaults, authority })),
    title: generateTaskTitle(description),
    description,
    ...(instructions && { profile_instructions: instructions }),
  };
}

/** Discover credentials and policy only for the selected worker after approval. */
export async function resolveStart(
  provider: Provider,
  task: Task,
  defaults: SharedSettings,
  check: () => void,
) {
  const requested = task.pending_start;
  if (!requested) return;
  const { repository, created_by: authority } = task;

  const input: Start = {
    ...task,
    provider_options: requested.options,
    approval_mode: requested.approval_mode,
  };

  const readiness = await provider.readiness?.(
    { retryFailed: true },
    repository,
    defaults,
  );

  check();
  if (readiness?.ready === false) throw new Error(readiness.message);
  let models: Promise<ModelChoice[]> | undefined;

  const readModels = () => {
    check();

    return (models ??=
      provider.models?.(defaults, repository) ?? Promise.resolve([]));
  };

  const catalog = () => readModels().catch(() => []);

  const {
    model,
    reasoning_effort: fitted,
    limited,
  } = await checkStartPolicy(
    provider,
    input,
    defaults,
    requested,
    repository,
    catalog,
  );

  const unsupported = async (
    model: string | undefined,
    effort: string | undefined,
  ) =>
    effort && effort !== "default"
      ? modelRejectingEffort(await catalog(), model, effort)
      : undefined;

  // Skip an unsupported saved effort. A requested effort is checked against the final model below.
  const rejecting = !requested.effort && (await unsupported(model, fitted));

  if (rejecting) {
    logEvent("info", "task.saved_effort_skipped", {
      provider: provider.id,
      model: rejecting,
      effort: fitted,
    });
  }

  const effort = rejecting ? undefined : fitted;

  // As with effort, a requested speed fails and a saved one is skipped. A
  // requested one also fails when the models can't be read.
  const { speed } = input;
  const read = requested.speed ? readModels : catalog;
  const speedReason = speed && (await speedRejection(read, model, speed));

  if (speedReason) {
    if (requested.speed) throw new Error(speedReason);

    logEvent("info", "task.saved_speed_skipped", {
      provider: provider.id,
      reason: speedReason,
    });
  }

  // Policy may have replaced the saved effort, so check the one that runs.
  const options = provider.taskPolicy.prepareStart({
    input: { ...input, model, reasoning_effort: effort },
    defaults,
    authority,
  });

  const req = {
    model,
    reasoning_effort: effort,
    speed: speedReason ? undefined : speed,
    ...options,
  };

  const rejected = await unsupported(req.model, req.reasoning_effort);

  if (rejected) {
    throw new Error(
      `Model ${rejected} does not support ${req.reasoning_effort} reasoning`,
    );
  }

  Object.assign(task, req);
  delete task.pending_start;

  return limited;
}

/**
 * Fits a start request to its project's Git state. An explicit worktree or
 * revision fails at once. A saved worktree default falls back to the project
 * folder, and a writing task records that it lost the isolation.
 */
export async function resolveProjectWorkspace(
  repository: string,
  req: Pick<Start, "revision" | "workspace_strategy" | "worker_profile">,
  defaults: SharedSettings,
  worktreeRequested: boolean,
): Promise<Pick<Task, "workspace_strategy" | "workspace_fallback">> {
  const savedWorktree = defaults.task.workspace_strategy === "worktree";

  if (req.workspace_strategy === "current_repo" && !savedWorktree) {
    return { workspace_strategy: req.workspace_strategy };
  }

  const state = await gitState(repository);
  if (state === "ready") return { workspace_strategy: req.workspace_strategy };

  if (worktreeRequested || req.revision !== "HEAD") {
    throw new Error(WORKTREE_NEEDS_GIT);
  }

  return {
    workspace_strategy: "current_repo",
    ...(!readOnlyRole(req.worker_profile)
      ? { workspace_fallback: state === "none" ? "no_git" : "no_commits" }
      : {}),
  };
}
