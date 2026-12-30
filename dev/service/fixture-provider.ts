import { setTimeout } from "node:timers/promises";

import { RunError } from "../../src/core/service/features/providers/run-error.ts";
import type { ProviderTaskPolicy } from "../../src/core/service/features/providers/task-policy.ts";
import type {
  Provider,
  RunContext,
  TurnOutput,
} from "../../src/core/service/features/providers/types.ts";
import type { ProviderMetadata } from "../../src/core/shared/providers/metadata.ts";
import type {
  ModelChoice,
  ProviderReadiness,
  SessionDeletionStatus,
} from "../../src/core/shared/providers/types.ts";
import type { Task } from "../../src/core/shared/tasks/model.ts";
import {
  fixtureCommands,
  fixtureModels,
  fixtureProviderCapabilities,
  fixtureProviderMetadata,
} from "./fixture-provider-metadata.ts";
import { fixtureTaskPolicy } from "./fixture-provider-policy.ts";
import {
  runFixtureTurn,
  type FixtureProviderRunState,
} from "./fixture-provider-runner.ts";

export interface FixtureProviderOptions {
  readiness?: "ready" | "unavailable" | "error";
  readinessDelayMs?: number;
  models?: "default" | "empty" | "error" | "error-once";
  modelsDelayMs?: number;
  modelChoices?: ModelChoice[];
  deleteSessionError?: boolean;
  sessionDeletionUnavailable?: boolean;
  closeError?: boolean;
  /** Managed policy as discovery would report it, read each time it's needed. */
  policy?: Provider["policy"];
  /** Defaults for incidental execution. Explicit wait/pace markers win. */
  turnDelayMs?: number;
  replyPaceMs?: number;
  /** Before taking steers, replacing the short slow/late timing windows. */
  beforeReply?: (context: RunContext) => Promise<void>;
  /** Hold a streaming boundary without relying on elapsed time. */
  beforeReplyChunk?: (context: RunContext, index: number) => Promise<void>;
}

/**
 * A development-only worker that makes no model calls, for the demo service
 * (dev/service/demo-service.ts) and tests. It is outside src/, so it never ships.
 */
export class FixtureProvider implements Provider {
  id = "fixture";
  metadata: ProviderMetadata = structuredClone(fixtureProviderMetadata);
  capabilities = { ...fixtureProviderCapabilities };
  policy?: Provider["policy"];

  private runState: FixtureProviderRunState = {
    sessions: new Map(),
    sessionStateTasks: new Set(),
  };

  taskPolicy: ProviderTaskPolicy;
  private modelChoices: ModelChoice[];
  private readonly runOptions: FixtureProviderOptions;

  constructor(options: FixtureProviderOptions = {}) {
    this.runOptions = { ...options };
    this.policy = options.policy;
    this.modelChoices = structuredClone(options.modelChoices ?? fixtureModels);

    this.taskPolicy = {
      ...fixtureTaskPolicy,
      validateSession: async (task) => {
        const session = this.sessionFor(task);

        if (!session) {
          throw new RunError(
            "session_missing",
            "Fixture session is unavailable in this service process",
          );
        }

        // Like a transcript that becomes readable again, it fails only once.
        if (session.unreadable) {
          delete session.unreadable;

          throw new Error(
            `EACCES: permission denied, access '${task.session_state_ref}'`,
          );
        }
      },
    };
  }

  async about() {
    return {
      displayName: this.metadata.displayName,
      cliName: "Fixture",
      readiness: await this.readiness(),
    };
  }

  async readiness(): Promise<ProviderReadiness> {
    const { readiness, readinessDelayMs = 0 } = this.runOptions;
    if (readinessDelayMs > 0) await setTimeout(readinessDelayMs);

    if (readiness === "error") {
      throw new Error("Fixture readiness check failed.");
    }

    if (readiness === "unavailable") {
      return {
        ready: false,
        message: "Fixture readiness was configured as unavailable.",
        details: { runtime: "fixture", configured: "unavailable" },
      };
    }

    return {
      ready: true,
      details: { runtime: "fixture", model_calls: "none" },
    };
  }

  async models() {
    const { modelsDelayMs = 0 } = this.runOptions;
    if (modelsDelayMs > 0) await setTimeout(modelsDelayMs);

    const { models } = this.runOptions;

    if (models === "error") {
      throw new Error("Fixture model discovery failed.");
    }

    if (models === "error-once") {
      this.runOptions.models = "default";
      throw new Error("Fixture model discovery failed once.");
    }

    if (models === "empty") return [];

    return structuredClone(this.modelChoices);
  }

  taskModels() {
    return this.models();
  }

  async commands() {
    return structuredClone(fixtureCommands);
  }

  private sessionFor(task: Task) {
    if (!task.session_id) return;
    const session = this.runState.sessions.get(task.session_id);

    return session?.stateRef === task.session_state_ref ? session : undefined;
  }

  async sessionDeletionStatus(task: Task): Promise<SessionDeletionStatus> {
    const session = this.sessionFor(task);

    if (this.runOptions.sessionDeletionUnavailable || !session) {
      return {
        available: false,
        message: "The session location could not be verified.",
      };
    }

    return {
      available: true,
      resources: [{ path: session.stateRef, kind: "file" }],
      version: JSON.stringify([task.session_id, session.stateRef]),
    };
  }

  async deleteSession(task: Task, expectedVersion?: string) {
    if (
      expectedVersion &&
      expectedVersion !== (await this.sessionDeletionStatus(task)).version
    ) {
      throw new Error(
        "Fixture session changed. Review the deletion details again.",
      );
    }

    if (this.runOptions.deleteSessionError) {
      throw new Error("Fixture session deletion failed.");
    }

    if (task.session_id) this.runState.sessions.delete(task.session_id);
    this.runState.sessionStateTasks.delete(task.id);
  }

  async close() {
    if (this.runOptions.closeError) {
      throw new Error("Fixture provider close failed.");
    }

    this.runState.sessions.clear();
    this.runState.sessionStateTasks.clear();
  }

  async run(c: RunContext, prompt: string): Promise<TurnOutput> {
    return runFixtureTurn(c, prompt, this.runState, this.runOptions);
  }
}
