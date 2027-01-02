import { z } from "zod";

import { attachmentsSchema } from "../../../../shared/attachments/model.ts";
import {
  manualAnswer,
  type ManualAnswer,
} from "../../../../shared/projects/project-review.ts";
import {
  budgetChangeSchema,
  startBudgetSchema,
  startSchema,
  type InputAuthority,
} from "../../../../shared/tasks/model.ts";
import { replyFrom } from "../../../../shared/tasks/task-list.ts";
import { attachTurnChanges } from "../../../features/changes/turn-files.ts";
import {
  autoRegisterChatProject,
  chatProjectAccess,
  sessionProject,
} from "../../../features/projects/chat-project.ts";
import { projectManager } from "../../../features/projects/projects.ts";
import { waitingOn } from "../../../features/tasks/conversation/attention.ts";
import {
  markerPattern,
  waitForTasks,
} from "../../../features/tasks/conversation/task-wait.ts";
import { pendingResponse } from "../../../features/tasks/input/pending-response.ts";
import {
  ProjectTargetError,
  RepositoryNotApproved,
} from "../../../features/workspaces/workspace.ts";
import { taskId, tool, type ToolContext } from "./definition.ts";
import { listTasksTool } from "./task-list-tool.ts";

/** Only a host that supplies the session project can default the repository. */
const startInput = (session?: true) =>
  startSchema
    .omit({ conversation_id: true })
    .extend({
      repository: session
        ? startSchema.shape.repository
            .optional()
            .describe(
              "Omit to use and approve the session project. Pass an absolute path for a subfolder, a linked worktree or another project root. A path never grants access.",
            )
        : startSchema.shape.repository,
      provider: startSchema.shape.provider.optional(),
      worker_profile: startSchema.shape.worker_profile.unwrap().optional(),
      workspace_strategy: startSchema.shape.workspace_strategy
        .unwrap()
        .optional(),
      budget: startBudgetSchema.optional(),
    })
    // A misnamed field would otherwise start the task without it.
    .strict();

type StartInput = z.infer<ReturnType<typeof startInput>> & {
  /** Null, from the panel, starts a task outside any chat. */
  conversation_id?: string | null;
};

/** Both start tools apply the host's project rules and the caller's authority. */
async function startTaskFromTool(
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

/** The agent's tools for starting and managing tasks. */
export function agentTaskTools(context: ToolContext) {
  const { c, owner, authority, host } = context;

  return {
    start_task: tool({
      title: "Start task",
      openWorld: true,
      panel: true,
      description:
        "Start a background task from the user's full request in description. You won't hear when it finishes unless you call wait_for_tasks before ending your turn. Follow pending_response. For project_access, no task exists yet, so retry once after approval. Use attachments for material the worker wouldn't find on its own.",
      schema: startInput(host.sessionProject).extend({
        attachments: attachmentsSchema,
      }),
      run: async (a, { conversation, directory }) => {
        const start = await startTaskFromTool(context, authority, directory, {
          ...a,
          conversation_id: conversation,
        });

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
      title: "Get task details",
      readOnly: true,
      description:
        "Read a task's full state, including its plan, queue, and changed files. attention says why it can't go on and what to do next. Read replies with list_messages.",
      schema: taskId,
      run: (a) => {
        const t = c.store.get(a.task_id, owner);

        const draft = c.drafts.get(t.id);
        const reply = replyFrom(c.store.latestEvent(t.id, "agent.reply"));
        const attention = waitingOn(c, t, reply);

        const result = {
          ...t,
          // Agents miscount a bare list when the user says "move item 4".
          queue: t.queue.map((m, index) => ({ item: index + 1, ...m })),
          ...pendingResponse(c, t),
          reply: reply ?? null,
          ...(attention && { attention }),
          ...(draft ? { draft } : {}),
        };

        attachTurnChanges(c.store.database, t.id, [result]);

        return result;
      },
    }),
    list_tasks: listTasksTool(context),
    wait_for_tasks: tool({
      title: "Wait for tasks",
      readOnly: true,
      description:
        "Wait for this chat's tasks while delegated work runs. Returns when one finishes, fails, stops, needs an answer or permission, or waits for a rate limit. changed says which tasks and why. Read replies with list_messages and follow any next_step, then call again with marker until running is 0. An empty changed only means nothing has happened yet. If the call moves to the background, don't poll. End your turn when you have nothing else to do, and the result wakes you.",
      schema: z.strictObject({
        marker: z
          .string()
          .regex(markerPattern)
          .optional()
          .describe("From the last result, so each change is reported once."),
      }),
      run: ({ marker }, { conversation, signal }) => {
        if (!conversation) {
          throw new Error(
            "This chat's ID is unknown, so its tasks can't be followed. Use list_messages with wait_seconds.",
          );
        }

        return waitForTasks(c, owner, conversation, marker, signal);
      },
    }),
    interrupt_task: tool({
      title: "Stop turn",
      description:
        "Stop the running turn and keep the session and workspace. Steers the turn hasn't taken move to the front of the queue, which stays paused until resume_queue or the next message. send_pending asks for the next turn now with those steers. If the queue stays paused, follow attention in get_task.",
      schema: taskId.extend({ send_pending: z.boolean().default(false) }),
      run: (a) => c.interrupt(owner, a.task_id, a.send_pending),
    }),
    update_budget: tool({
      title: "Change cost limit",
      destructive: true,
      description:
        "Raise or remove an idle task's cost limit without sending a message or starting a turn. To continue the task too, call send_message afterwards. In your reply, tell the user the previous limit, the amount spent and the new limit from the returned budget. If you removed the limit, also warn that it can't be set again on this task.",
      schema: taskId.extend({ budget: budgetChangeSchema }),
      run: (a) => c.updateBudget(owner, a.task_id, a.budget),
    }),
  };
}

/** The app-only tool for starting tasks. */
export function taskTools(context: ToolContext) {
  const { c, owner, host } = context;

  return {
    app_start_task: tool({
      title: "Start task from panel",
      openWorld: true,
      conversation: "chat",
      description:
        "User interface only: create a task with the user-selected native permission mode.",
      schema: startInput(host.sessionProject).extend({
        conversation_id: startSchema.shape.conversation_id.nullable(),
        project_answer: manualAnswer.optional(),
      }),
      run: async ({ project_answer, ...input }, { directory }) => {
        if (project_answer?.action === "cancel") {
          c.manualStarts.cancel(owner, project_answer.request_id);

          return { cancelled: true };
        }

        const task = await startTaskFromTool(
          context,
          "user",
          directory,
          input,
          project_answer ?? true,
        );

        if ("review_project" in task) {
          return { review_project: task.review_project, message: task.message };
        }

        return task.project_review
          ? { project_review: task.project_review }
          : task;
      },
    }),
  };
}
