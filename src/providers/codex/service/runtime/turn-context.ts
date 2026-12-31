import type { z } from "zod";

import type { RunContext } from "../../../../core/service/features/providers/types.ts";
import type { PermissionProfile } from "../../shared/settings.ts";
import type { tokenCounts } from "../../shared/usage.ts";
import type { AppServerClient } from "./app-server-client.ts";
import type { PatchFile } from "./file-approvals.ts";

/** Codex retains its execution, so every turn gets `RunContext.execution`. */
export type CodexContext = RunContext & {
  execution: NonNullable<RunContext["execution"]>;
};

export function requireExecution(ctx: RunContext): asserts ctx is CodexContext {
  if (!ctx.execution) throw new Error("Missing turn execution.");
}

type TokenCounts = z.infer<typeof tokenCounts>;

/** What one Codex turn tracks while its server runs. */
export interface ExecutionState {
  policy: {
    model: string;
    effective?: {
      approvalPolicy: "never" | "on-request";
      approvalsReviewer: "user" | "auto_review";
      permissions: string;
      mode: PermissionProfile;
      model: string;
      effort?: string;
      subagents: boolean;
    };
  };
  patches?: Record<string, PatchFile[]>;
  usage?: TokenCounts;
  compaction?: { id: string; tokens: { before: number; after: number } };
  baseline?: TokenCounts;
  /**
   * Session files of this server's children by thread ID, which follow-ups
   * share. A child that Codex can't find has none.
   */
  childFiles: Map<string, string | undefined>;
  /** Live events and history replay share one status per native item. */
  items: Map<string, "started" | "completed">;
  outcome?: {
    status: string;
    error?: string;
    reply: string;
  };
  retained?: {
    rootTurns: Record<string, number>;
    children: Set<string>;
    retiring?: true;
  };
  missingHistory?: Set<number>;
  manualCompact?: true;
  promptId: string;
  threadId?: string;
  turnId?: string;
  dispatched: boolean;
  dispatchedAt?: number;
}

export interface ConnectedTurn {
  client: AppServerClient;
  ctx: CodexContext;
  state: ExecutionState;
}
