import "../../../src/providers/register.ts";

import type { ProviderPolicy } from "../../../src/core/shared/providers/types.ts";
import {
  windowActivity,
  windowTurnActivity,
} from "../../../src/core/shared/tasks/activity/activity-tail.ts";
import { idleBudgetUpdate } from "../../../src/core/shared/tasks/budget.ts";
import { busyStatuses } from "../../../src/core/shared/tasks/model.ts";
import {
  catalogRead,
  codexReadiness,
  previewAbout,
  previewCodexWorker,
  previewRuntimeChoice,
  type PreviewRuntime,
} from "./about.ts";
import { previewArchiveTool } from "./archive-tools.ts";
import { previewCommands, previewTaskModels } from "./composer-tools.ts";
import { previewTasks } from "./fixtures.ts";
import { livePreview, type PreviewData } from "./live-preview.ts";
import {
  originalResponseResult,
  withoutOriginalResponses,
} from "./original-response-tools.ts";
import { openPanel, panelContext } from "./panel-context.ts";
import {
  previewMarkSeen,
  previewPendingUpdates,
} from "./pending-update-tools.ts";
import { previewPinTool } from "./pin-tools.ts";
import { previewPlanUsage, type PreviewPlanUsageState } from "./plan-usage.ts";
import { previewChat } from "./preview-chat.ts";
import { previewClaudeWorker } from "./preview-claude-worker.ts";
import { previewSettings } from "./preview-settings.ts";
import {
  missingTaskFolder,
  previewProjectTool,
  projectsWith,
} from "./project-scenarios.ts";
import { PREVIEW_QUEUE_TOOLS, previewQueueTool } from "./queue-tools.ts";
import {
  previewSandboxMetadata,
  previewSandboxSetup,
} from "./sandbox-setup.ts";
import { previewTaskDeletion } from "./task-deletion-tools.ts";
import { previewList } from "./task-list-tools.ts";
import { PREVIEW_UNREAD_TOOLS, previewUnreadTool } from "./unread-tools.ts";
import {
  withPreviewView,
  type ViewPart,
  type ViewParts,
} from "./view-tools.ts";

/** Settings the dev host controls; the service reads them from user settings. */
export type PreviewOptions = {
  autoRegisterChatProject?: boolean;
  parentApproval?: boolean;
  /** Reports Claude as not ready, as the service does for an unsupported CLI. */
  claudeUnavailable?: boolean;
  /** Reports Claude's claude.ai sign-in ending within the warning period. */
  claudeSignInEnding?: boolean;
  /** Reports no sign-in for Codex, and for Claude in a project. */
  signedOut?: boolean;
  /** Reports that Claude can't sandbox Bash, with the sandbox required in settings. */
  claudeSandboxUnavailable?: boolean;
  /** Reports that Codex has no Windows sandbox set up. */
  codexSandboxMissing?: boolean;
  /** Reports a Windows computer, with the service on Windows or in WSL. */
  runsIn?: PreviewRuntime;
  /** Managed policies reported by provider discovery. */
  managedPolicy?: Partial<Record<"claude" | "codex", ProviderPolicy>>;
  /** Which plan usage the view reports. Normal when unset. */
  planUsage?: PreviewPlanUsageState;
  /** Applies budget changes to fixture tasks instead of rejecting the action. */
  successfulBudgetUpdates?: boolean;
  /** Leaves launch task data to the delayed list read when inspecting loading. */
  deferTaskList?: boolean;
  /** Replaces the preview tasks and their reads, as the showcase does with its story. */
  data?: PreviewData;
  /** Repositories registered during the preview; the dev host keeps them. */
  addedProjects?: string[];
  removedProjects?: string[];
  projectNames?: Record<string, string>;
};

/** Applies a budget increase to an idle preview task, matching the service. */
function raisePreviewBudget(taskId: unknown, value: unknown) {
  const task = previewTasks.find((candidate) => candidate.id === taskId);
  if (!task) throw new Error("Task not found");

  if (busyStatuses.includes(task.status)) {
    throw new Error("A task's budget can only be changed while it is idle.");
  }

  Object.assign(task, idleBudgetUpdate(task, value));

  return { budget: task.budget, status: task.status };
}

/** A view part, read from the fixtures as the service reads it. */
function previewViewPart(
  part: ViewPart,
  args: Record<string, unknown>,
  options: PreviewOptions,
  data: PreviewData,
): unknown {
  if (part === "projects") return projectsWith(options);
  if (part === "list") return previewList(data, args, options);

  if (part === "pending") {
    return { tasks: previewPendingUpdates(args.conversation_id) };
  }

  const { taskFor, eventsFor, tasks } = data;
  const events = withoutOriginalResponses(eventsFor(args.task_id));
  const after = Number(args.after ?? 0);
  const task = tasks.find((task) => task.id === args.task_id);

  if (part === "activity") {
    return windowActivity(events, after, task?.provider === "codex");
  }

  if (!task) return { items: [], next_cursor: 0 };

  return {
    ...previewChat(taskFor(task), events, args),
    models: previewTaskModels(options, task),
    ...(missingTaskFolder(task) && { missing: true }),
  };
}

/** Use one fixture clock sample for the revision, draft and every part of the view. */
function previewWait(
  args: Record<string, unknown>,
  options: PreviewOptions,
  data: PreviewData,
) {
  const target = args.draft as { task_id?: unknown } | undefined;
  const { tasks, taskFor, draftFor, revision } = data;

  const read = {
    revision,
    ...(target && {
      draft: draftFor(target.task_id) ?? null,
      running: tasks.some(
        (task) =>
          task.id === target.task_id && taskFor(task).status === "running",
      ),
    }),
  };

  if (!args.view) return read;
  const { chat, activity } = args.view as ViewParts;
  const selectedId = chat?.task_id ?? activity?.task_id;
  const selected = tasks.find((task) => task.id === selectedId);

  return withPreviewView(
    args,
    read,
    (part, partArgs) => previewViewPart(part, partArgs, options, data),
    tasks,
    previewPlanUsage(options.planUsage, selected?.provider),
    options.autoRegisterChatProject,
  );
}

/** Apply fixture-only actions to the preview until the page reloads. */
function previewAction(
  name: string,
  args: Record<string, unknown>,
  options: PreviewOptions,
) {
  if (name === "app_raise_budget") {
    if (!options.successfulBudgetUpdates) {
      throw new Error(
        "Design preview only. No worker or service action was executed.",
      );
    }

    return raisePreviewBudget(args.task_id, args.budget);
  }

  if (PREVIEW_UNREAD_TOOLS.includes(name)) return previewUnreadTool(name, args);
  if (name === "app_mark_updates_seen") return previewMarkSeen(args);
  if (name === "app_set_up_sandbox") return previewSandboxSetup(args.option);

  if (name === "set_tasks_archived") {
    return previewArchiveTool(previewTasks, args);
  }

  if (name === "app_stop_and_archive_tasks") {
    const stopping = { ...args, archived: true, stop: true };

    return previewArchiveTool(previewTasks, stopping);
  }

  if (name === "app_set_task_pins") return previewPinTool(previewTasks, args);

  const task = previewTasks.find((task) => task.id === args.task_id);

  if (PREVIEW_QUEUE_TOOLS.includes(name)) {
    return previewQueueTool(task, name, args);
  }

  if (name !== "app_rename_task" && name !== "app_set_task_speed") {
    throw new Error(
      "Design preview only. No worker or service action was executed.",
    );
  }

  if (!task) throw new Error("Task not found");

  if (name === "app_rename_task") {
    const title = typeof args.title === "string" ? args.title.trim() : "";

    if (!title || title.length > 200) {
      throw new Error("Task title must contain 1 to 200 characters");
    }

    task.title = title;
  } else {
    task.next_speed = String(args.speed);
  }

  return task;
}

/** Read the task and event data requested by this call. */
function previewTaskRead(
  name: string,
  args: Record<string, unknown>,
  options: PreviewOptions,
) {
  if (name === "app_wait_for_updates" || name === "app_list_tasks") {
    const data = options.data ?? { ...livePreview(), tasks: previewTasks };

    return name === "app_list_tasks"
      ? previewList(data, args, options)
      : previewWait(args, options, data);
  }

  const tasks = options.data?.tasks ?? previewTasks;

  if (name === "app_preview_task_deletion") {
    return previewTaskDeletion(tasks, args);
  }

  if (name === "app_get_original_response") {
    return originalResponseResult(
      (options.data ?? livePreview()).eventsFor(args.task_id),
      args,
    );
  }

  const task = tasks.find((task) => task.id === args.task_id);
  if (name === "app_list_commands") return { commands: previewCommands(task) };

  if (name === "app_get_turn_activity") {
    return windowTurnActivity(
      withoutOriginalResponses(
        (options.data ?? livePreview()).eventsFor(args.task_id),
      ),
      Number(args.turn),
      task?.provider === "codex",
    );
  }

  if (name === "app_get_task_file_path") {
    if (!task?.workspace || task.workspace_removed) {
      throw new Error("Workspace unavailable.");
    }

    const path = String(args.path);

    return { path: path.startsWith("/") ? path : `${task.workspace}/${path}` };
  }

  return undefined;
}

/** Read, export, or save the preview's settings. */
function previewSettingsTool(name: string, options: PreviewOptions) {
  switch (name) {
    case "get_settings": {
      const { schema, values } = previewSettings(options);

      return { schema, values };
    }

    case "app_get_settings":
      return previewSettings(options);
    case "app_export_settings":
      return {
        document: JSON.stringify(
          {
            format: 3,
            version: previewAbout(options).build.version,
            settings: previewSettings(options).values,
          },
          null,
          2,
        ),
      };
    case "app_save_settings_file":
      return {
        // Long enough to show how the panel wraps a path it can't shorten.
        path: `/Users/${"long-name-".repeat(12)}/delegated-work-settings-2026-11-05T09-36-05Z.json`,
      };
    default:
      return undefined;
  }
}

/**
 * Fixture tool results for the panel dev host. Tools in FIXTURE_SERVICE_TOOLS
 * are not here: the dev host sends them to the fixture service
 * (dev/panel/fixture-service/service.ts), which answers with the real service code.
 */
export function previewTool(
  name: string,
  args: Record<string, unknown> = {},
  options: PreviewOptions = {},
): unknown {
  switch (name) {
    case "app_get_about":
      return previewAbout(options);
    case "app_get_runtime_choice":
    case "app_set_runtime_choice":
      return previewRuntimeChoice(options.runsIn, args.distro)[name];
    case "app_check_plugin_installs":
      return { duplicate: false };
    case "open_subagent_platform":
      return openPanel(args, options);
    case "app_open_subagent_platform_global":
      return openPanel({ conversation_id: null }, options);
    case "get_panel_context":
      return panelContext(args, options);
    case "app_record_timing":
    case "app_refresh_plan_usage":
      return {};
    case "list_workers":
      return catalogRead(args.catalog, [
        previewClaudeWorker(options, args.repository),
        {
          ...previewCodexWorker,
          readiness: codexReadiness(options.signedOut),
          metadata: previewSandboxMetadata(options),
          ...(options.signedOut
            ? { models: undefined }
            : { policy: options.managedPolicy?.codex }),
        },
      ]);
    default:
      return (
        previewProjectTool(name, args, options) ??
        previewSettingsTool(name, options) ??
        previewTaskRead(name, args, options) ??
        previewAction(name, args, options)
      );
  }
}
