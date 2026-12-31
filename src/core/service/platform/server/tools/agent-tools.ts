import { z } from "zod";

import { attachmentsSchema } from "../../../../shared/attachments/model.ts";
import type { ManualAnswer } from "../../../../shared/projects/project-review.ts";
import { PARENT_SUPERVISION_PROTOCOL } from "../../../../shared/tasks/conversation/parent-protocol.ts";
import { WAITING_MESSAGE_LIMIT } from "../../../../shared/tasks/conversation/waiting-limit.ts";
import {
  startBudgetSchema,
  startSchema,
  type InputAuthority,
} from "../../../../shared/tasks/model.ts";
import { replyFrom, taskSummary } from "../../../../shared/tasks/task-list.ts";
import {
  autoRegisterChatProject,
  chatProjectAccess,
  currentChatProject,
  sessionProject,
} from "../../../features/projects/chat-project.ts";
import { projectManager } from "../../../features/projects/projects.ts";
import {
  settingsReadOutputSchema,
  settingsUpdateOutputSchema,
  settingsUpdateSchema,
} from "../../../features/settings/settings-tool-schemas.ts";
import {
  MAX_MESSAGE_WAIT_SECONDS,
  pollMessages,
  readMessages,
} from "../../../features/tasks/conversation/message-poll.ts";
import { pendingResponse } from "../../../features/tasks/input/pending-response.ts";
import type { SendOptions } from "../../../features/tasks/runtime/send-requests.ts";
import { countTasks } from "../../../features/tasks/storage/task-counts.ts";
import {
  ProjectTargetError,
  RepositoryNotApproved,
} from "../../../features/workspaces/workspace.ts";
import {
  panelContextInput,
  resolvePanelContext,
} from "../../panel/panel-context.ts";
import {
  messageInput,
  queuedMessage,
  taskId,
  taskListInput,
  tool,
  type ToolContext,
} from "./definition.ts";
import { responseTool } from "./response.ts";

/** Only a host that supplies the session project can default the repository. */
const startInput = (session?: true) =>
  startSchema
    .extend({
      repository: session
        ? startSchema.shape.repository
            .optional()
            .describe(
              "Omit to use and approve the session project. Pass an absolute path for a subfolder, a linked worktree or another project root. A path never grants access.",
            )
        : startSchema.shape.repository,
      conversation_id: startSchema.shape.conversation_id.nullable(),
      provider: startSchema.shape.provider.optional(),
      worker_profile: startSchema.shape.worker_profile.unwrap().optional(),
      workspace_strategy: startSchema.shape.workspace_strategy
        .unwrap()
        .optional(),
      budget: startBudgetSchema.optional(),
    })
    // A misnamed field would otherwise start the task without it.
    .strict();

type StartInput = z.infer<ReturnType<typeof startInput>>;

/** Both start tools apply the host's project rules and the caller's authority. */
export async function startTaskFromTool(
  { c, owner, host }: ToolContext,
  authority: InputAuthority,
  directory: string | undefined,
  input: StartInput,
  interaction?: true | ManualAnswer,
) {
  const session = host.sessionProject
    ? await sessionProject(c, directory, input.repository)
    : undefined;

  if (session && "review_project" in session) {
    if (interaction) throw new ProjectTargetError(session.message);

    return session;
  }

  // Answering a settings prompt must not re-add a project the user removed.
  if (!session && typeof interaction !== "object") {
    await autoRegisterChatProject(c, owner, directory, input.repository);
  }

  // Null opts out of host correlation. Stored tasks use an optional string.
  const start = c.start(
    owner,
    {
      ...input,
      repository: session?.repository ?? input.repository,
      conversation_id: input.conversation_id ?? undefined,
    },
    host,
    authority,
    { interaction, alias: session?.alias },
  );

  if (host.sessionProject || !c.projects) return start;

  return start.catch((error: unknown) => {
    if (!(error instanceof RepositoryNotApproved)) throw error;

    const chat = input.conversation_id === null ? undefined : directory;

    return chatProjectAccess(c, chat, error.repository);
  });
}

/** Both send tools report the same receipt. Each passes its authenticated sender. */
export async function sendMessage(
  { c, owner }: ToolContext,
  sender: InputAuthority,
  {
    task_id,
    message,
    ...options
  }: SendOptions & { task_id: string; message: string },
) {
  const { message_id, state, task } = await c.send(
    owner,
    task_id,
    message,
    sender,
    options,
  );

  return {
    message_id,
    state,
    status: task.status,
    ...(task.project_review && { waiting_reason: task.waiting_reason }),
    ...pendingResponse(c, task),
  };
}

/** Tools the parent agent calls; the panel uses some of them too. */
export function agentTools(context: ToolContext) {
  const { c, owner, authority, host } = context;

  return {
    get_panel_context: tool({
      readOnly: true,
      conversation: "panel",
      description:
        "Resolve panel defaults for repository, revision and conversation from explicit arguments, host_directory or this conversation's history. task_id selects an owned task. null conversation_id means all conversations. Never registers a project or starts work. For approval guidance, use get_current_project.",
      schema: panelContextInput,
      run: (a) => resolvePanelContext(c, owner, a, host.sessionProject),
    }),
    list_projects: tool({
      readOnly: true,
      description:
        "List approved folders and linked worktrees without granting access. Pass an available checkout's repository to start_task. Skip missing folders. For linked worktrees, project names the main checkout, inherited means it supplies approval, and checkout_branch names the current branch when known. Only git: ready supports new worktrees. For an unapproved chat project, follow get_current_project's next_step.",
      schema: z.strictObject({}),
      run: () => c.projects?.listWithGit() ?? [],
    }),
    get_current_project: tool({
      readOnly: true,
      description:
        "Find the current chat's project from host directory metadata and report its Git state. The registered field indicates whether the project is approved, including through a parent folder or main checkout. If false, follow next_step. This tool never grants access.",
      schema: z.strictObject({}),
      run: (_, { directory }) =>
        currentChatProject(c, owner, directory, host.sessionProject),
    }),
    get_settings: tool({
      readOnly: true,
      description:
        "Read the user's delegation defaults. The schema marks user-only groups with userOnly: true.",
      schema: z.strictObject({
        catalog: z
          .enum(["omit", "display"])
          .optional()
          .describe(
            "Omit model discovery for saved values alone or use display for available suggestions while lists load.",
          ),
      }),
      outputSchema: settingsReadOutputSchema,
      run: async ({ catalog }) =>
        c.settings.read(
          owner,
          host,
          catalog === "omit"
            ? []
            : await c.availableWorkers(owner, undefined, catalog),
        ),
    }),
    update_settings: tool({
      description:
        "Change task and model defaults with a nested partial of get_settings values. Groups marked userOnly (profiles, approvals, projects and providers) need the user's settings panel. Omitted settings and existing tasks stay unchanged.",
      schema: settingsUpdateSchema(),
      outputSchema: settingsUpdateOutputSchema,
      run: (a) => c.settings.update(owner, a, host, authority),
    }),
    start_task: tool({
      openWorld: true,
      panel: true,
      conversation: "chat",
      description:
        "Start a background task from the user's full request in description. Follow pending_response. For project_access, no task exists. Retry once after approval. If a task ID exists, keep it and do not start it again. Use attachments for material the worker wouldn't find on its own. To show an existing task, open the panel with its task_id instead of starting another.",
      schema: startInput(host.sessionProject).extend({
        attachments: attachmentsSchema,
      }),
      run: async (a, { directory }) => {
        const start = await startTaskFromTool(context, authority, directory, a);

        if ("review_project" in start) {
          return projectManager(c).requests.open({
            owner,
            host: host.id,
            path: a.repository ?? start.review_project,
            repository: start.review_project,
            fallback: start.fallback,
            target: start.target,
            decider: () => c.settings.shared(owner).approvals.decider,
          });
        }

        return { ...start, ...pendingResponse(c, start) };
      },
    }),
    get_task: tool({
      readOnly: true,
      description:
        "Read a task's full state: status, turn (the number of turns started), pending input, draft (the message being written), pending steers not yet taken, queue (messages waiting for their own turn, and whether an interrupt paused it), plan (the worker's latest steps and their status, with stale when a later message reached the worker), branch for worktree tasks and an excerpt of the latest reply. Read the conversation with list_messages.",
      schema: taskId,
      run: (a) => {
        const t = c.store.get(a.task_id, owner);

        const draft = c.drafts.get(t.id);

        return {
          ...t,
          ...pendingResponse(c, t),
          reply: replyFrom(c.store.latestEvent(t.id, "agent.reply")) ?? null,
          ...(draft ? { draft } : {}),
        };
      },
    }),
    list_tasks: tool({
      readOnly: true,
      conversation: "chat",
      description:
        "List your tasks as summaries, newest first, optionally filtered by conversation and repository. null conversation_id means all conversations, and omitting it can mean only the current chat. To count tasks, set mode to counts. Each summary has the task's status, turn, the kind of any pending_input, error, queued message count, plan progress (done, total and the current step) and an excerpt of its latest reply. Read a task's full state with get_task and its conversation with list_messages.",
      schema: taskListInput.extend({
        mode: z
          .enum(["summaries", "counts"])
          .optional()
          .describe(
            "summaries (default) lists the tasks. counts returns only the scope it applied, the total, and how many tasks have each status and archive state. Groups without tasks are left out.",
          ),
      }),
      run: (a) => {
        const filters = {
          conversation: a.conversation_id || undefined,
          repository: a.repository || undefined,
          archived: a.archived,
        };

        if (a.mode === "counts") {
          return {
            // The host can fill in the chat, so name what was counted.
            scope: {
              conversation_id: filters.conversation ?? null,
              repository: filters.repository ?? null,
              archived: a.archived,
            },
            ...countTasks(c.store, owner, filters),
          };
        }

        return c.store
          .list(owner, filters)
          .map(({ task, reply, archivedAt }) =>
            taskSummary(task, reply, archivedAt),
          );
      },
    }),
    list_workers: tool({
      readOnly: true,
      description:
        "List installed providers, profiles and capabilities. Pass the task's repository for project models, sign-in and managed limits. Before approval, model choices come from global settings and readiness checks only the installation. When readiness.ready is false, report readiness.message to the user instead of retrying. An explicitly requested blocked choice fails. A blocked saved permission can have a fallback. The worker enforces policy when it runs.",
      schema: z.strictObject({
        repository: z.string().optional(),
        catalog: z
          .enum(["read", "omit", "refresh", "display"])
          .optional()
          .describe(
            "Use omit for readiness alone, display for immediately available suggestions, or refresh to wait for a new read.",
          ),
      }),
      run: (a) => c.availableWorkers(owner, a.repository, a.catalog),
    }),
    interrupt_task: tool({
      description:
        "Stop the running turn and keep the session and workspace. Steers the turn hasn't taken move to the front of the queue, which stays paused until the next message. send_pending starts the next turn now with those steers.",
      schema: taskId.extend({ send_pending: z.boolean().default(false) }),
      run: (a) => c.interrupt(owner, a.task_id, a.send_pending),
    }),
    send_message: tool({
      description: `Send the worker a message. An idle task starts its next turn unless project review, a retry or uncertain delivery holds it. Follow pending_response for project reviews. Resolve other holds in the panel. New turns can recreate a removed worktree. If access changes, the worker may need a fresh session without prior context. While a turn runs, delivery decides how the message arrives. A task holds at most ${WAITING_MESSAGE_LIMIT} waiting messages, queued or pending steers, so further steers and queued messages fail until one is taken or removed. Returns message_id and state: started, pending_steer or queued. Read replies with list_messages.`,
      schema: messageInput,
      run: (a) => sendMessage(context, authority, a),
    }),
    remove_queued_message: tool({
      description:
        "Withdraw a message you queued before its turn starts. Messages the user queued stay.",
      schema: queuedMessage,
      run: (a) => c.removeQueued(owner, a.task_id, a.message_id, "parent"),
    }),
    respond: responseTool(context),
    list_messages: tool({
      readOnly: true,
      description: `Read a task's conversation after a cursor: the request, messages from you and the user, worker messages, each successful turn's reply (kind reply) and a line for each visual the worker showed the user in the panel (kind visual), with the path of its file, which you can read. Pass next_cursor back as after. With wait_seconds (at most ${MAX_MESSAGE_WAIT_SECONDS}), it waits for a new message, the end of the turn or an input request. A wait that times out includes draft, the message being written. Also returns status, turn, running, pending_input, queued_messages (the queued message count) and plan progress while the worker has a plan. A plan update alone doesn't end a wait. A reply or a failed or interrupted turn without a reply (kind outcome) can include changes with the turn's net files and line counts. Incomplete files have unknown counts. unrecorded_commands means command edits may be missing. Late edits return the updated entry with the same ID. ${PARENT_SUPERVISION_PROTOCOL}`,
      schema: taskId.extend({
        after: z.number().int().nonnegative().default(0),
        wait_seconds: z
          .number()
          .min(0)
          .max(MAX_MESSAGE_WAIT_SECONDS)
          .default(0),
      }),
      run: async (a, { signal }) => {
        const result = await pollMessages(
          c,
          owner,
          a.task_id,
          a.after,
          a.wait_seconds,
          signal,
        );

        // The parent has now picked up the updates this read covered.
        c.pendingUpdates.clearRange(
          owner,
          a.task_id,
          a.after,
          result.next_cursor,
        );

        return result;
      },
    }),
    get_message: tool({
      readOnly: true,
      description:
        "Read one message or turn outcome by task and message ID, including its file summary if available, independent of the polling cursor.",
      schema: taskId.extend({ message_id: z.string().min(1) }),
      run: (a) => {
        const [message] = readMessages(
          c.store,
          c.visuals,
          owner,
          a.task_id,
          0,
          a.message_id,
        ).messages;

        if (!message) throw new Error("Message not found");

        if (message.kind === "reply") {
          c.pendingUpdates.clear(owner, [message.event_id]);
        }

        return { message };
      },
    }),
    list_events: tool({
      readOnly: true,
      description:
        "Read the full ordered execution log after an optional cursor: tool calls, worker messages and lifecycle events. For the conversation, use list_messages.",
      schema: taskId.extend({
        after: z.number().int().nonnegative().default(0),
      }),
      run: (a) => c.store.events(a.task_id, owner, a.after),
    }),
  };
}
