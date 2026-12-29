import { z } from "zod";

import { panelAttachmentsSchema } from "../../../../shared/attachments/model.ts";
import {
  groupAnswer,
  manualAnswer,
} from "../../../../shared/projects/project-review.ts";
import { budgetRaiseSchema } from "../../../../shared/tasks/model.ts";
import { aboutInfo, openDataDirectory } from "../../service/about.ts";
import { activeRuntime } from "../../wsl/windows-host.ts";
import { activityTools } from "./activity-tools.ts";
import {
  sendMessage,
  startTaskFromTool,
  type agentTools,
} from "./agent-tools.ts";
import { taskId, tool, type ToolContext } from "./definition.ts";
import { panelTimingTool } from "./panel-timing-tool.ts";
import { panelViewTools } from "./panel-view-tools.ts";
import { pendingUpdateTools } from "./pending-update-tools.ts";
import { projectTools } from "./project-tools.ts";
import { queueTools } from "./queue-tools.ts";
import { runtimeTools } from "./runtime-tools.ts";
import { settingsTransferTools } from "./settings-transfer-tools.ts";
import { taskLifecycleTools } from "./task-lifecycle-tools.ts";

/**
 * App-only tools, named with an `app_` prefix, including the host's own. The
 * panel and host call them on the user's behalf. `callTool` refuses them to
 * other callers. Several extend an agent tool with user authority.
 */
export function userTools(
  context: ToolContext,
  tools: ReturnType<typeof agentTools>,
) {
  const { c, owner, host } = context;

  return {
    app_get_about: tool({
      readOnly: true,
      description:
        "User interface only: plugin build, SDK versions and local runtime diagnostics.",
      schema: z.strictObject({ refresh: z.boolean().default(false) }),
      run: ({ refresh }) => aboutInfo(c, refresh),
    }),
    app_open_data_directory: tool({
      description:
        "User interface only: open the service data directory in the service host's file manager.",
      schema: z.strictObject({}),
      run: () => openDataDirectory(),
    }),
    app_set_up_sandbox: tool({
      description:
        "User interface only: set up the provider's command sandbox on this computer with the option the user pressed. Without an option, wait for a running setup. Returns within 20 seconds.",
      schema: z.strictObject({
        provider: z.string(),
        option: z.string().optional(),
      }),
      run: async ({ provider, option }) => {
        const setup = c.providers.get(provider)?.sandboxSetup;

        if (!setup) {
          throw new Error("Sandbox setup is unavailable for this worker.");
        }

        if (option) setup.start(option);

        return setup.wait(20_000);
      },
    }),
    ...(activeRuntime() && runtimeTools),
    ...host.tools?.(context),
    ...projectTools(c, owner),
    app_start_task: tool({
      ...tools.start_task,
      schema: tools.start_task.schema.extend({
        attachments: panelAttachmentsSchema,
        project_answer: manualAnswer.optional(),
      }),
      // The panel already shows the new task, so it opens no inline panel.
      panel: false,
      description:
        "User interface only: create a task with the user-selected native permission mode.",
      run: async ({ project_answer, ...input }, directory) => {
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

        return "project_review" in task && task.project_review
          ? { project_review: task.project_review }
          : task;
      },
    }),
    app_set_review_servers: tool({
      description:
        "User interface only. Change the server choice on a pending review.",
      schema: groupAnswer
        .pick({ requests: true })
        .extend({ servers: z.boolean() }),
      run: ({ requests, servers }) =>
        c.reviews.setServers(owner, requests, servers),
    }),
    app_answer_project_review: tool({
      description:
        "User interface only. Decide the listed requests for one worker and checkout.",
      schema: groupAnswer,
      run: (answer) => c.reviews.answer(owner, answer),
    }),
    app_send_message: tool({
      ...tools.send_message,
      schema: tools.send_message.schema.extend({
        attachments: panelAttachmentsSchema,
      }),
      description:
        "User interface only: send the user's message to a task, as send_message does.",
      run: (a) => sendMessage(context, "user", a),
    }),
    app_list_commands: tool({
      readOnly: true,
      description:
        "User interface only: the slash commands the task's session offers, for composer suggestions. Commands a task refuses are left out.",
      schema: taskId,
      run: async (a) => ({ commands: await c.commands(owner, a.task_id) }),
    }),
    app_raise_budget: tool({
      description:
        "User interface only: raise the cost limit on an idle task without starting a turn. Set max_cost_usd to null to remove it.",
      schema: taskId.extend({ budget: budgetRaiseSchema }),
      run: (a) => {
        const task = c.applyBudget(owner, a.task_id, a.budget);

        return { budget: task.budget, status: task.status };
      },
    }),
    ...panelViewTools(c, owner, host.planUsageProvider),
    ...queueTools(c, owner),
    app_submit_input: tool({
      ...tools.submit_input,
      description:
        "User interface only: submit the user decision for the exact pending request.",
      run: (a) =>
        c.input(
          owner,
          a.task_id,
          a.request_id,
          a.approved,
          a.input,
          a.message,
          "user",
        ),
    }),
    app_update_settings: tool({
      ...tools.update_settings,
      description:
        "User interface only: save delegation defaults, including native permission mode and approval decision maker.",
      run: (a) => c.settings.update(owner, a, host),
    }),
    ...settingsTransferTools(context),
    ...activityTools(c, owner),
    app_record_timing: panelTimingTool(),
    ...taskLifecycleTools(c, owner),
    ...pendingUpdateTools(c, owner),
  };
}
