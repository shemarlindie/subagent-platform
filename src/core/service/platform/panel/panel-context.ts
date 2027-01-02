import { z } from "zod";

import { maxPathLength } from "../../../shared/filesystem/path-limit.ts";
import {
  acceptsHostDirectory,
  type PanelOutput,
} from "../../../shared/panel/panel-contract.ts";
import type { Task } from "../../../shared/tasks/model.ts";
import type {
  ReadCompletedMode,
  ReadCompletedPaging,
} from "../../../shared/tasks/read-completed-pages.ts";
import {
  panelTask,
  type PanelTaskList,
} from "../../../shared/tasks/task-list.ts";
import { resolveHostProject } from "../../features/projects/chat-project.ts";
import {
  approvedFolder,
  projectRepository,
} from "../../features/projects/projects.ts";
import type { Control } from "../../features/tasks/runtime/control.ts";
import type { TaskFilters } from "../../features/tasks/storage/task-rows.ts";
import { linkedCheckout } from "../../features/workspaces/checkout.ts";
import { WindowsWorktreeError } from "../../features/workspaces/git.ts";
import type { HostHints } from "../host/host-adapter.ts";

export const panelContextInput = z.strictObject({
  conversation_id: z.string().min(1).max(256).nullable().optional(),
  repository: z.string().min(1).optional(),
  revision: z.string().min(1).optional(),
  task_id: z.string().optional(),
  host_directory: z
    .string()
    .max(maxPathLength)
    .optional()
    .describe(
      "Optional local directory hint as a file URI. The service checks existing approvals. The hint never grants access.",
    ),
});

export type PanelContextInput = z.infer<typeof panelContextInput>;

/**
 * Fills in the chat and folder a host reports. They scope the panel and never
 * grant access. A selected task supplies its own scope.
 */
export function withPanelHints<T extends PanelContextInput>(
  args: T,
  { conversation, directory }: HostHints,
): T {
  return {
    ...(conversation &&
      args.task_id === undefined && { conversation_id: conversation }),
    ...(directory &&
      acceptsHostDirectory(args, conversation) && {
        host_directory: directory,
      }),
    ...args,
  };
}

/** A task link selects its task, including when opened in the all-chats panel. */
export function taskPanelContext(
  task: Task,
  conversation = task.conversation_id ?? null,
) {
  return {
    panel_scope: {
      conversation_id: conversation,
      repository: task.repository,
      ...(task.project && { project: task.project }),
      revision: task.revision,
    },
    panel_selection: { task_id: task.id, tab: "chat" },
  } satisfies PanelOutput;
}

/** Validate explicit arguments against the owned task before showing it. */
async function openTask(c: Control, task: Task, args: PanelContextInput) {
  if (
    args.conversation_id != null &&
    task.conversation_id !== args.conversation_id
  ) {
    throw new Error("Task belongs to a different conversation");
  }

  const repository = await projectRepository(
    c,
    args.repository ?? task.repository,
  );

  if (repository !== task.repository) {
    throw new Error("Task belongs to a different repository");
  }

  if (args.revision && args.revision !== task.revision) {
    throw new Error("Task uses a different revision");
  }

  return taskPanelContext(task, args.conversation_id);
}

/** Claude keeps its session checkout. Only Codex can infer a checkout from chat history. */
async function checkoutDefault(
  c: Control,
  owner: string,
  conversation: string | null,
  session: boolean,
  preferred?: string,
) {
  if (!conversation || (preferred && !session)) {
    return { repository: preferred };
  }

  let checkout = preferred;

  if (!session) {
    for (const { repository } of c.store.chatCheckouts(owner, conversation)) {
      if ((await approvedFolder(c, repository)) !== repository) continue;
      if (checkout) return undefined;
      checkout = repository;
    }
  }

  if (!checkout) return undefined;

  return {
    repository: checkout,
    revision: c.store.latestInConversation(owner, conversation, checkout)
      ?.revision,
  };
}

/** Correlation and defaults only. Registry and task ownership remain authoritative. */
export async function resolvePanelContext(
  c: Control,
  owner: string,
  args: PanelContextInput,
  session = false,
): Promise<PanelOutput> {
  if (args.task_id) return openTask(c, c.store.get(args.task_id, owner), args);
  const conversation = args.conversation_id ?? null;

  const hint = args.repository
    ? undefined
    : await resolveHostProject(c, owner, args.host_directory, session).catch(
        (error: unknown) => {
          // The panel still opens. Starting a task reports the problem.
          if (error instanceof WindowsWorktreeError) return undefined;
          throw error;
        },
      );

  const checkout = await checkoutDefault(
    c,
    owner,
    conversation,
    session,
    args.repository
      ? await projectRepository(c, args.repository)
      : hint?.repository,
  );

  const repository = checkout?.repository;
  const project = repository && (await linkedCheckout(repository)).project;

  return {
    ...(hint &&
      !hint.repository &&
      args.conversation_id !== null &&
      hint.candidate.repository !== repository && {
        panel_project_candidate: hint.candidate,
      }),
    panel_scope: {
      conversation_id: conversation,
      ...(repository && {
        repository,
        ...(project && { project }),
        revision: args.revision ?? checkout.revision ?? "HEAD",
      }),
    },
  };
}

/**
 * The opening list and `app_list_tasks` always include pinned, blocked,
 * explicitly requested and newest tasks. Mode controls how many other
 * read completed tasks to show.
 */
export function panelTaskList(
  c: Control,
  owner: string,
  scope: TaskFilters,
  mode: ReadCompletedMode,
  paging: ReadCompletedPaging = {},
): PanelTaskList {
  if (mode === "all") {
    return { tasks: panelTasks(c, owner, scope) };
  }

  const { include, ...filters } = scope;

  const { ids, ...counts } = c.store.taskList(
    owner,
    filters,
    include,
    mode === "page" ? paging : undefined,
  );

  // Included IDs can bypass archive and paging filters, never the chat.
  return {
    tasks: panelTasks(c, owner, { ids, conversation: filters.conversation }),
    ...counts,
  };
}

/**
 * The tasks the panel lists. The opening data has them so a reload can place
 * Chat's "New" divider without waiting for the list fetch.
 */
function panelTasks(c: Control, owner: string, filters: TaskFilters) {
  return c.store
    .list(owner, filters, true)
    .map(({ task, reply, read, archivedAt, pinPosition }) =>
      panelTask(
        task,
        task.status === "running" ? c.store.recentEvents(task.id, owner) : [],
        reply,
        c.drafts.get(task.id),
        { read, archivedAt, pinPosition },
      ),
    );
}
