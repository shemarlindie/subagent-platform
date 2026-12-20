import type { RunContext } from "../../src/core/service/features/providers/types.ts";
import { startSchema, type Task } from "../../src/core/shared/tasks/model.ts";
import {
  claudeOverrideDefaults,
  resolveClaudePolicy,
} from "../../src/providers/claude/shared/permissions.ts";
import {
  FixtureProvider,
  type FixtureProviderOptions,
} from "./fixture-provider.ts";

export function task(id = "task_fixture"): Task {
  return {
    ...startSchema.parse({
      repository: "/repo",
      provider: "fixture",
      description: "Exercise the fixture provider",
    }),
    id,
    title: "Fixture test",
    owner: "alice",
    created_by: "user",
    repository: "/fixture/repository",
    status: "running",
    created_at: "2026-10-10T00:00:00.000Z",
    updated_at: "2026-10-10T00:00:00.000Z",
    turn: 1,
    runtime_ms: 0,
    pending_steers: [],
    queue: [],
    provider_options: {
      fixture: {
        permission_mode: "default",
        approval_decider: "user",
        permission_source: "setting",
        claude_policy: resolveClaudePolicy(claudeOverrideDefaults),
      },
    },
  };
}

/** Collect the activity and completion events emitted by SDK fixture prompts. */
export function context(currentTask = task()) {
  const events: { type: string; data: Record<string, unknown> }[] = [];

  const emit = (type: string, data: Record<string, unknown>) =>
    events.push({ type, data });

  const runContext = {
    task: currentTask,
    signal: new AbortController().signal,
    acceptSteers: () => {},
    promptSent: () => {},
    session: () => {},
    delta: () => {},
    emit,
    emitOpaque: emit,
  } as unknown as RunContext;

  return { events, runContext };
}

/** Keep incidental provider work immediate while preserving explicit timing markers. */
export function fixtureProvider(options: FixtureProviderOptions = {}) {
  return new FixtureProvider({ turnDelayMs: 0, replyPaceMs: 0, ...options });
}
