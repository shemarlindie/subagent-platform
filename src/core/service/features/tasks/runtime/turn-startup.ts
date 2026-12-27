import { withSessionOption } from "../../../../shared/providers/options.ts";
import type { Task } from "../../../../shared/tasks/model.ts";
import { now } from "../../../../shared/time.ts";
import { RunError } from "../../providers/run-error.ts";
import type { Provider } from "../../providers/types.ts";
import { missingCheckout } from "../../workspaces/checkout.ts";
import { gitState } from "../../workspaces/git.ts";
import type { ActiveTurn } from "./active-turn.ts";
import type { Control } from "./control.ts";
import { logStartLimited } from "./execution-logging.ts";
import { limitTurnModel } from "./policy-check.ts";
import { discoverySettings } from "./project-check.ts";
import { checkout, planWorkspace } from "./task-worktree.ts";
import { measureTaskWait } from "./timing.ts";

/** Moves a task to its next turn, which runs at the speed picked for it. */
export function countTurn(t: Task) {
  t.turn++;
  if (!t.next_speed) return;
  t.speed = t.next_speed;
  delete t.next_speed;
  // The session's last report is about the earlier speed.
  t.provider_options = withSessionOption(t, "speed", undefined);
}

/**
 * Readies a turn up to the provider run and records each step's timing:
 * repository validation, workspace preparation and session selection, which
 * marks the turn running. Resolves with why a new session started, if one did.
 */
export async function startTurn(
  c: Control,
  active: ActiveTurn,
  provider: Provider,
  begin: number,
) {
  const { task: t, checkProject } = active;
  const { signal } = active.abort;
  const timing = { task_id: t.id, turn: t.turn };
  const { projects } = c;

  if (projects) {
    await measureTaskWait(
      "repository_validation",
      timing,
      () => projects.resolve(t.repository),
      { signal },
    );
  }

  const defaults = discoverySettings(c, provider, t.owner, t.project_scope);
  checkProject?.();
  const limited = await limitTurnModel(provider, t, defaults, checkProject);

  checkProject?.();

  if (limited) {
    c.store.event(t, "agent.limited", limited);
    logStartLimited(t, limited);
  }

  await measureTaskWait(
    "workspace_preparation",
    { ...timing, workspace_strategy: t.workspace_strategy },
    () => prepareWorkspace(c, t),
    { signal, detail: (action) => ({ workspace_action: action }) },
  );

  c.store.save(t);
  signal.throwIfAborted();

  return measureTaskWait(
    "session_selection",
    timing,
    () => beginTurn(c, t, provider, begin),
    {
      signal,
      detail: (reason) => ({
        session: reason ? "new" : "resumed",
        new_session_reason: reason,
      }),
    },
  );
}

/** The turn's prompt: a new session's whole context, or only what's unsent. */
export function turnPrompt(
  c: Control,
  t: Task,
  provider: Provider,
  newSession: string | undefined,
  signal: AbortSignal,
) {
  return measureTaskWait(
    "prompt_assembly",
    { task_id: t.id, turn: t.turn, session: newSession ? "new" : "resumed" },
    async () =>
      newSession
        ? { text: c.prompts.sessionPrompt(t), command: undefined }
        : c.prompts.resumedInput(t, provider),
    { signal },
  );
}

/**
 * Readies the task's workspace for a turn: creates it on the first turn,
 * recreates a removed worktree, and clears the latest-turn edits.
 */
async function prepareWorkspace(c: Control, t: Task) {
  let action: "created" | "recreated" | "reused" = "reused";

  const worktree = t.workspace_strategy === "worktree";

  if (!t.workspace || (worktree && (await missingCheckout(t.workspace)))) {
    if (worktree && t.project_scope) {
      throw new Error(
        "The worktree changed before launch. Retry the checkout.",
      );
    }

    const { from } = await checkout(c, t, await planWorkspace(c, t));
    action = from ? "recreated" : "created";
  }

  t.no_git = await workspaceWithoutGit(t);

  // Only a new control-plane turn resets the latest-turn edits.
  c.changes.clearTurn(t);

  return action;
}

/** Read each turn so a later git init or removed .git takes effect. */
export async function workspaceWithoutGit(task: Task) {
  if (task.workspace_strategy === "current_repo" && task.workspace) {
    return (await gitState(task.workspace)) === "none" || undefined;
  }

  return undefined;
}

/**
 * Marks the turn running, starting a new provider session when the saved
 * one can't continue. Resolves with why a new session started, if one did.
 */
async function beginTurn(
  c: Control,
  t: Task,
  provider: Provider,
  begin: number,
) {
  const newSession = await c.prompts.newSessionReason(
    t,
    provider,
    c.sessionOwner(t.provider),
  );

  // A new session would run the command without the conversation.
  if (newSession && t.turn > 1 && c.prompts.unsentCommand(t, provider)) {
    // The next message mustn't carry the command into its prompt.
    c.store.recordEffect(() => c.store.messages.received(t.id, t.turn));
    throw new RunError("command_needs_session");
  }

  if (newSession) clearSession(t);

  t.status = "running";
  t.started_at ??= now();
  t.run_started_at = new Date(begin).toISOString();
  t.session_owner = c.sessionOwner(t.provider);

  c.store.transaction(() => {
    if (newSession && t.turn > 1) {
      c.store.event(t, "task.session_started", {
        reason: t.replay_from_turn === t.turn ? "project_settings" : newSession,
      });
    }

    c.store.save(t);
    c.store.event(t, "task.started", { turn: t.turn });
  });

  return newSession;
}

/** Release metadata bound to the session that cannot continue. */
export function clearSession(t: Task) {
  delete t.session_id;
  delete t.session_state_ref;
  delete t.session_deletion_version;
  delete t.session_cost_usd;
}
