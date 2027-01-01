import { randomUUID } from "node:crypto";

import type { TaskAttachment } from "../../../../shared/attachments/model.ts";
import type { EventPayloadMap } from "../../../../shared/events/event-contract.ts";
import type {
  ManualAnswer,
  ProjectReview,
} from "../../../../shared/projects/project-review.ts";
import { assertSelectedProviderOptions } from "../../../../shared/providers/options.ts";
import { REQUEST_ID } from "../../../../shared/tasks/conversation/messages.ts";
import {
  startSchema,
  type InputAuthority,
  type Start,
  type Task,
} from "../../../../shared/tasks/model.ts";
import { now } from "../../../../shared/time.ts";
import { PolicyRejectedError } from "../../../platform/logging/error-metadata.ts";
import { providerUnavailable } from "../../providers/registration.ts";
import type { Provider } from "../../providers/types.ts";
import type { SettingsHost } from "../../settings/settings.ts";
import { linkedCheckout } from "../../workspaces/checkout.ts";
import { gitState, WORKTREE_NEEDS_GIT } from "../../workspaces/git.ts";
import type { Control } from "./control.ts";
import { logStartLimited } from "./execution-logging.ts";
import { isChoice } from "./policy-check.ts";
import {
  discoverySettings,
  inspectTask,
  recheckStart,
  type TaskInspection,
} from "./project-check.ts";
import {
  applyScope,
  checkAnswer,
  decideProject,
  retryReview,
} from "./project-decision.ts";
import type { ProjectAccess, ProjectGuard } from "./project-guard.ts";
import { prepareRequest, resolveStart } from "./start-request.ts";

export type StartArguments = [
  owner: string,
  input: unknown,
  host: SettingsHost,
  authority?: InputAuthority,
  options?: {
    interaction?: true | ManualAnswer;
    alias?: Task["checkout_alias"];
  },
];

/** Pin the worker, profile and requested model before any fresh provider read. */
async function requestedTask(
  c: Control,
  owner: string,
  input: unknown,
  host: SettingsHost,
  authority: InputAuthority,
  { repository, inheritedFrom }: ProjectAccess,
  alias: Task["checkout_alias"],
) {
  const asked = input as Partial<Start>;

  const { attachments: _, ...parsed } = startSchema.parse(
    c.settings.taskInput(owner, input, host, c.catalogs.get(owner)),
  );

  assertSelectedProviderOptions(parsed.provider, parsed.provider_options);
  const provider = c.providers.get(parsed.provider);
  if (!provider) throw new Error(providerUnavailable(parsed.provider));
  const defaults = c.settings.shared(owner);
  const explicitEffort = isChoice(asked.reasoning_effort);

  const options = prepareRequest(provider, {
    input: parsed,
    explicitEffort,
    defaults,
    authority,
  });

  if (
    parsed.workspace_strategy === "worktree" &&
    (await gitState(repository)) !== "ready"
  ) {
    throw new Error(WORKTREE_NEEDS_GIT);
  }

  return {
    ...parsed,
    ...options,
    // The approved main identifies the project even if the lookup fails.
    project: inheritedFrom,
    ...(await linkedCheckout(repository)),
    repository,
    id: `task_${randomUUID()}`,
    owner,
    created_by: authority,
    status: "queued",
    pending_start: {
      options: parsed.provider_options,
      approval_mode: parsed.approval_mode,
      model: !!asked.model,
      effort: explicitEffort,
      speed: isChoice(asked.speed),
    },
    checkout_alias:
      alias ??
      (parsed.repository !== repository
        ? { path: parsed.repository, target: repository }
        : undefined),
    pending_steers: [],
    queue: [],
    created_at: now(),
    updated_at: now(),
    turn: 0,
    runtime_ms: 0,
  } satisfies Task;
}

interface PreparedStart {
  check: () => void;
  limited?: EventPayloadMap["agent.limited"];
}

/** A decision can release a single draft or a group. Every task resolves its own worker options. */
export async function prepareStart(
  c: Control,
  provider: Provider,
  task: Task,
  guard: () => void,
  answer?: ManualAnswer,
): Promise<PreparedStart> {
  if (answer) checkAnswer(task.project_review, answer);

  const pause = (review: ProjectReview) => {
    c.reviews.hold(task, { ...review, saved: !!task.project_review?.saved });

    return { check: guard };
  };

  let inspection: TaskInspection | undefined;
  const gate = provider.projectSettings;

  try {
    if (answer) await decideProject(c, provider, [task], answer, guard);

    if (gate) inspection = await inspectTask(c, provider, task);
  } catch (error) {
    return pause(retryReview(task, error));
  }

  if (inspection?.review) return pause(inspection.review);

  const check = () => {
    guard();
    inspection?.check();
  };

  try {
    check();

    const defaults = discoverySettings(
      c,
      provider,
      task.owner,
      inspection?.scope,
    );

    const resolved = await resolveStart(provider, task, defaults, check);

    if (resolved && inspection) {
      check();
      inspection = await recheckStart(c, provider, task, inspection);
      if (inspection.review) return pause(inspection.review);
    }

    if (resolved) {
      Object.assign(task, resolved.options);
      delete task.pending_start;
    }

    // A queued follow-up can still be interrupted before it takes a worker slot.
    if (inspection && !task.turn) {
      applyScope(c, provider, task, inspection.scope);
    }

    delete task.project_review;
    delete task.waiting_reason;
    task.status = "queued";

    return { check, limited: resolved?.limited };
  } catch (error) {
    if (
      !task.project_review ||
      (answer && error instanceof PolicyRejectedError)
    ) {
      throw error;
    }

    return pause(retryReview(task, error));
  }
}

/** Initial and resumed requests publish the task and its queue event together. */
export function saveStart(
  c: Control,
  task: Task,
  ready: PreparedStart,
  snapshots?: TaskAttachment[],
) {
  c.store.transaction(() => {
    ready.check();
    c.store.save(task);
    if (snapshots) c.attachments.save(task.id, snapshots);
    if (task.status !== "queued") return;
    c.store.event(task, "task.queued");

    if (ready.limited) {
      c.store.event(task, "agent.limited", ready.limited);
      logStartLimited(task, ready.limited);
    }
  });
}

/** A manual wait saves only its confirmation token. Delegated waits keep their task ID and attachments. */
export async function startTask(
  c: Control,
  guard: ProjectGuard,
  ...[
    owner,
    input,
    host,
    authority = "user",
    { interaction, alias } = {},
  ]: StartArguments
) {
  const asked = input as Partial<Record<keyof Start, unknown>>;

  if (interaction && authority !== "user") {
    throw new Error("Project review requires the user interface.");
  }

  // A matching answer is single-use even if the project has since lost access.
  const answer = typeof interaction === "object" ? interaction : undefined;

  const pending =
    answer && c.manualStarts.take(owner, answer.request_id, host.id, input);

  const access = await (c.projects ?? c.workspaces).access(
    startSchema.shape.repository.parse(asked.repository),
  );

  const { repository } = access;

  const task: Task =
    pending ??
    (await requestedTask(c, owner, input, host, authority, access, alias));

  if (task.repository !== repository) {
    throw new Error("The checkout changed. Review the draft again.");
  }

  const provider = c.providers.get(task.provider);
  if (!provider) throw new Error(providerUnavailable(task.provider));

  return guard.start(access, async (check) => {
    const result = await prepareStart(c, provider, task, check, answer);

    if (interaction && task.project_review) {
      result.check();
      c.manualStarts.remember(task, input, host.id, task.project_review.id);

      return task;
    }

    const attachments =
      startSchema.shape.attachments.parse(asked.attachments) ?? [];

    try {
      const snapshots = await c.attachments.prepare(
        task.id,
        repository,
        attachments,
        REQUEST_ID,
      );

      saveStart(c, task, result, snapshots);
    } catch (error) {
      if (attachments.length) await c.taskData.discard(task.id);
      throw error;
    }

    return task;
  });
}
