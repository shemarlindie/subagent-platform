import { z } from "zod";

import { maxPathLength } from "../../../../shared/filesystem/path-limit.ts";
import { resolveHostProject } from "../../../features/projects/chat-project.ts";
import { approvedFolder } from "../../../features/projects/projects.ts";
import type { TaskFilters } from "../../../features/tasks/storage/task-rows.ts";
import { linkedCheckout } from "../../../features/workspaces/checkout.ts";
import type { ToolContext, ToolRequest } from "./definition.ts";

/** What an agent's reads of tasks cover. */
export const taskScopeInput = z.strictObject({
  scope: z
    .enum(["chat", "project", "all"])
    .default("chat")
    .describe(
      "chat (default) is this chat, project is this project in every chat, and all is every project and chat.",
    ),
  project: z
    .string()
    .min(1)
    .max(maxPathLength)
    .optional()
    .describe("Another project's path, for scope project."),
  repository: z.string().optional().describe("Only this checkout."),
});

type TaskScope = z.output<typeof taskScopeInput>;

/**
 * The main checkout of a named project, or of the one the chat runs in. Either
 * can be a linked worktree. A folder that isn't approved is used as it is,
 * since Git runs only in approved ones.
 */
async function mainCheckout(
  { c, owner, host }: ToolContext,
  named: string | undefined,
  directory: string | undefined,
) {
  const found = named
    ? undefined
    : await resolveHostProject(c, owner, directory, host.sessionProject);

  const folder = named ?? found?.candidate.repository;

  if (!folder) {
    throw new Error(
      "This chat's project is unknown. Pass its path as project.",
    );
  }

  const approved = found?.repository ?? (await approvedFolder(c, named));
  if (!approved) return folder;

  return (await linkedCheckout(approved)).project ?? approved;
}

/**
 * The filters for a scope. Throws when the app didn't say which chat or
 * project this is, since an empty list would look like there are no tasks.
 */
export async function taskScope(
  context: ToolContext,
  { scope, project, repository }: TaskScope,
  { conversation, directory }: ToolRequest,
): Promise<Pick<TaskFilters, "conversation" | "project" | "repository">> {
  if (project && scope !== "project") {
    throw new Error("Use scope project to read another project's tasks.");
  }

  if (scope === "chat" && !conversation) {
    throw new Error("This chat's ID is unknown. Use scope project or all.");
  }

  return {
    conversation: scope === "chat" ? conversation : undefined,
    project:
      scope === "project"
        ? await mainCheckout(context, project, directory)
        : undefined,
    repository: repository || undefined,
  };
}
