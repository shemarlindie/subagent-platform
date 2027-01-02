import { z } from "zod";

import { maxPathLength } from "../../../../shared/filesystem/path-limit.ts";
import { MAX_MISSING_CHECKOUTS } from "../../../../shared/projects/project-key.ts";
import type { InputAuthority } from "../../../../shared/tasks/model.ts";
import { Control } from "../../../features/tasks/runtime/control.ts";
import { archivedFilters } from "../../../features/tasks/storage/task-rows.ts";
import type { HostAdapter, HostHints } from "../../host/host-adapter.ts";

/**
 * The input of a tool that takes a task. Tool inputs are strict, so a misnamed
 * field fails instead of being dropped.
 */
export const taskId = z.strictObject({ task_id: z.string() });

/** A read of a task's events after a cursor. */
export const taskCursor = taskId.extend({
  after: z.number().int().nonnegative().default(0),
});

export const deletionConfirmation = z.string().regex(/^[0-9a-f]{64}$/);

export const missingRepositories = z
  .array(z.string().min(1).max(maxPathLength))
  .min(1)
  .max(MAX_MISSING_CHECKOUTS);

const archivedFilter = z
  .enum(archivedFilters)
  .default("exclude")
  .describe(
    "exclude (default) leaves archived tasks out, include lists them too and only lists just them. Archived tasks carry archived_at.",
  );

/** A time as stored: ISO in UTC. Piped, so the tool's schema stays a plain string. */
export const time = z
  .string()
  .pipe(z.iso.datetime({ offset: true }))
  .transform((value) => new Date(value).toISOString());

/** What the agent's and the panel's task lists both take. */
export const taskListInput = {
  archived: archivedFilter,
  search: z.string().max(1000).optional(),
};

/** Request metadata supplied by the transport, separate from tool arguments. */
export interface ToolRequest extends HostHints {
  signal?: AbortSignal;
}

/**
 * A tool whose handler receives its schema's parsed output. `run` uses method
 * syntax so any tool widens to `AnyTool` for name-based dispatch.
 */
type Tool<S extends z.ZodType, R> = {
  /** The name apps show in place of the tool's ID. */
  title: string;
  description: string;
  schema: S;
  outputSchema?: z.ZodType;
  /** Only reads state, so the proxy may safely send it twice. */
  readOnly?: boolean;
  /** Only trusted user interfaces may call this tool. */
  userOnly?: boolean;
  /** Agents lose this tool when the user turns off additional chat tools. */
  additional?: boolean;
  /** Some inputs remove something no later call can restore or recreate. */
  destructive?: boolean;
  openWorld?: boolean;
  /** Returns a task and opens the panel inline beside the chat. */
  panel?: boolean;
  run(args: z.output<S>, request: ToolRequest): R;
};

export type AnyTool = Tool<z.ZodType<Record<string, unknown>>, unknown>;

export const tool = <S extends z.ZodType, R>(definition: Tool<S, R>) =>
  definition;

/** What a group of tools runs against: the service, the caller and its authority. */
export interface ToolContext {
  c: Control;
  owner: string;
  authority: InputAuthority;
  /** The requesting host, whose own settings apply. */
  host: Pick<
    HostAdapter,
    "id" | "defaultProvider" | "planUsageProvider" | "sessionProject" | "tools"
  >;
}
