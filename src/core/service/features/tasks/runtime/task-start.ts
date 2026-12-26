import { randomUUID } from "node:crypto";

import type { EventPayloadMap } from "../../../../shared/events/event-contract.ts";
import type { ManualAnswer } from "../../../../shared/projects/project-review.ts";
import { assertSelectedProviderOptions } from "../../../../shared/providers/options.ts";
import { REQUEST_ID } from "../../../../shared/tasks/conversation/messages.ts";
import {
  startSchema,
  type InputAuthority,
  type Start,
  type Task,
} from "../../../../shared/tasks/model.ts";
import { now } from "../../../../shared/time.ts";
import type { Provider } from "../../providers/types.ts";
import type { SettingsHost } from "../../settings/settings.ts";
import { linkedCheckout } from "../../workspaces/checkout.ts";
import type { Control } from "./control.ts";
import { logStartLimited } from "./execution-logging.ts";
import { isChoice } from "./policy-check.ts";
import {
  checkAnswer,
  decideProject,
  holdProject,
  prepareStart,
  retryReview,
} from "./project-decision.ts";
import type { ProjectGuard } from "./project-guard.ts";
import { prepareRequest, resolveProjectWorkspace } from "./start-request.ts";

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
  repository: string,
  alias: Task["checkout_alias"],
) {
  const asked = input as Partial<Start>;

  const { attachments: _, ...parsed } = startSchema.parse(
    c.settings.taskInput(owner, input, host, c.catalogs.get(owner)),
  );

  assertSelectedProviderOptions(parsed.provider, parsed.provider_options);
  const provider = c.providers.get(parsed.provider);
  if (!provider) throw new Error("Provider is not enabled");
  const defaults = c.settings.shared(owner);
  const options = prepareRequest(provider, parsed, defaults, authority);

  const workspace = await resolveProjectWorkspace(
    repository,
    parsed,
    defaults,
    asked.workspace_strategy === "worktree",
  );

  return {
    ...parsed,
    ...options,
    ...workspace,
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
      effort: isChoice(asked.reasoning_effort),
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

async function prepare(
  c: Control,
  provider: Provider,
  t: Task,
  check: () => void,
  answer?: ManualAnswer,
) {
  if (answer) checkAnswer(t.project_review, answer);
  let saved = !!t.project_review?.saved;

  try {
    if (answer) {
      saved = (await decideProject(c, provider, [t], answer, check)) || saved;
    }

    return await prepareStart(c, provider, t, check, saved);
  } catch (error) {
    if (!answer) throw error;
    holdProject(t, retryReview(t, error, saved));

    return undefined;
  }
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

  const access = await (c.projects ?? c.workspaces).access(
    startSchema.shape.repository.parse(asked.repository),
  );

  const { repository } = access;

  if (interaction && authority !== "user") {
    throw new Error("Project review requires the user interface.");
  }

  const answer = typeof interaction === "object" ? interaction : undefined;

  const task: Task = answer
    ? c.manualStarts.take(owner, answer.request_id, host.id, input)
    : await requestedTask(c, owner, input, host, authority, repository, alias);

  if (task.repository !== repository) {
    throw new Error("The checkout changed. Review the draft again.");
  }

  const provider = c.providers.get(task.provider);
  if (!provider) throw new Error("Provider is not enabled");

  return guard.start(access, async (check) => {
    const result = await prepare(c, provider, task, check, answer);

    if (interaction && task.project_review) {
      c.manualStarts.ask(task, input, host.id, task.project_review);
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

      c.store.transaction(() => {
        check();
        result?.check();
        c.store.save(task);
        c.attachments.save(task.id, snapshots);
        if (result) recordQueued(c, task, result.limited);
      });
    } catch (error) {
      if (attachments.length) await c.taskData.discard(task.id);
      throw error;
    }

    return task;
  });
}

export function recordQueued(
  c: Control,
  task: Task,
  limited: EventPayloadMap["agent.limited"] | undefined,
) {
  c.store.event(task, "task.queued");

  if (limited) {
    c.store.event(task, "agent.limited", limited);
    logStartLimited(task, limited);
  }
}
