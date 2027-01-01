import { z } from "zod";

import { maxPathLength } from "../../../../shared/filesystem/path-limit.ts";
import { folderDecision } from "../../../../shared/projects/folder-trust.ts";
import { approvalChange } from "../../../../shared/projects/project-approval.ts";
import { currentChatProject } from "../../../features/projects/chat-project.ts";
import { browseProject } from "../../../features/projects/project-picker.ts";
import { projectManager } from "../../../features/projects/projects.ts";
import {
  changeProjectApproval,
  projectApprovals,
} from "../../../features/tasks/runtime/approval-settings.ts";
import type { Control } from "../../../features/tasks/runtime/control.ts";
import {
  deletionConfirmation,
  missingRepositories,
  taskId,
  tool,
  type ToolContext,
} from "./definition.ts";

const projectName = z.string().trim().min(1).max(200);

const removal = z
  .strictObject({
    delete_tasks: z.boolean().default(false),
    delete_agent_task: z.boolean().default(false),
    confirmation: deletionConfirmation.optional(),
  })
  .refine(
    (a) => !a.delete_tasks || !!a.confirmation,
    "Review the task removal list before deleting project task data.",
  )
  .refine(
    (a) => a.delete_tasks || !a.delete_agent_task,
    "Provider sessions are removed only with project task data.",
  );

/** Resolve a registered project and provide a registration recheck for writes. */
async function trustTarget(c: Control, provider: string, path: string) {
  const projects = projectManager(c);
  const repository = await projects.resolve(path);
  const check = () => projects.assertRegisteredRepository(path, repository);
  check();
  const trust = c.providers.get(provider)?.folderTrust;
  if (!trust) throw new Error("Folder trust is unavailable for this worker.");

  return { repository, trust, check };
}

/** The agent's reads of approved projects and the chat's own. */
export function agentProjectTools({ c, owner, host }: ToolContext) {
  return {
    list_projects: tool({
      title: "List projects",
      readOnly: true,
      description:
        "List approved folders and linked worktrees without granting access. Pass an available checkout's repository to start_task. Skip missing folders. For linked worktrees, project names the main checkout, inherited means it supplies approval, and checkout_branch names the current branch when known. Only git: ready supports new worktrees. For an unapproved chat project, follow get_current_project's next_step.",
      schema: z.strictObject({}),
      run: () => c.projects?.listWithGit() ?? [],
    }),
    get_current_project: tool({
      title: "Get current project",
      readOnly: true,
      description:
        "Find the current chat's project from host directory metadata and report its Git state. The registered field indicates whether the project is approved, including through a parent folder or main checkout. If false, follow next_step. This tool never grants access.",
      schema: z.strictObject({}),
      run: (_, { directory }) =>
        currentChatProject(c, owner, directory, host.sessionProject),
    }),
  };
}

/** App-only tools for the user's registered projects. */
export function projectTools(c: Control, owner: string) {
  return {
    app_list_project_approvals: tool({
      title: "List project approvals",
      description:
        "User interface only. List this owner's saved worker settings approvals.",
      readOnly: true,
      schema: z.strictObject({}),
      run: () => projectApprovals(c, owner),
    }),
    app_update_project_approval: tool({
      title: "Change project approval",
      description:
        "User interface only. Save the server choice for one approved checkout or revoke its project settings.",
      schema: approvalChange,
      run: (change) => changeProjectApproval(c, owner, change),
    }),
    app_stop_project_turn: tool({
      title: "Stop turn after project change",
      description:
        "User interface only. Stop a turn that was running when project access changed.",
      schema: taskId.extend({ turn: z.number().int().positive() }),
      run: async ({ task_id, turn }) => {
        const task = c.active.get(task_id)?.task;

        if (task?.owner !== owner || task.turn !== turn) {
          return { stopped: false };
        }

        await c.interrupt(owner, task_id);

        return { stopped: true };
      },
    }),
    app_read_folder_trust: tool({
      title: "Check folder trust",
      description:
        "User interface only: read the registered project's native folder trust.",
      readOnly: true,
      schema: z.strictObject({
        provider: z.string(),
        repository: z.string().min(1).max(maxPathLength),
      }),
      run: async (a) => {
        const { trust, repository } = await trustTarget(
          c,
          a.provider,
          a.repository,
        );

        return trust.read(repository);
      },
    }),
    app_write_folder_trust: tool({
      title: "Change folder trust",
      description:
        "User interface only: update and verify the selected project's native folder trust.",
      schema: folderDecision.extend({ provider: z.string() }),
      run: async ({ provider, ...decision }) => {
        const { trust, check } = await trustTarget(
          c,
          provider,
          decision.repository,
        );

        const { home, ...result } = await trust.write(decision, check);

        if (!result.error && result.folder_trust.effective === "trusted") {
          c.reviews.approvalSaved(owner, {
            kind: "trust",
            provider,
            source: result.folder_trust.repository,
            home,
          });
        }

        return result;
      },
    }),
    app_register_project: tool({
      title: "Add project",
      description:
        "User interface only: approve and persist a folder selected by the user, with or without Git. Does not approve its parent or nested repositories.",
      schema: z.strictObject({
        repository: z.string().min(1).max(maxPathLength),
        name: projectName.optional(),
        exact: z
          .boolean()
          .optional()
          .describe(
            "Reject a redirected path or a conflicting parent approval.",
          ),
      }),
      run: ({ repository, ...options }) =>
        projectManager(c).register(repository, "repository", options),
    }),
    app_browse_project: tool({
      title: "Choose project folder",
      description:
        "User interface only: open a native folder picker on the local Windows or macOS computer. Returns a path or null on cancellation; never registers a project.",
      schema: z.strictObject({}),
      run: () => browseProject(),
    }),
    app_rename_project: tool({
      title: "Rename project",
      description:
        "User interface only: rename a registered project without changing its repository or tasks.",
      schema: z.strictObject({
        repository: z.string().min(1).max(maxPathLength),
        name: projectName,
      }),
      run: (a) => projectManager(c).rename(a.repository, a.name),
    }),
    app_remove_missing_projects: tool({
      title: "Remove missing projects",
      destructive: true,
      description:
        "User interface only: revoke approvals for reviewed folders that are still missing. With delete_tasks, delete the reviewed folders' tasks only if all folders are still missing. Keep worktrees and branches.",
      schema: removal.safeExtend({ repositories: missingRepositories }),
      run: (a) =>
        c.removeMissingProjects(
          owner,
          a.repositories,
          a.delete_tasks ? a.confirmation : undefined,
          a.delete_agent_task,
        ),
    }),
    app_remove_project: tool({
      title: "Remove project",
      destructive: true,
      description:
        "User interface only: remove a saved project approval. With delete_tasks, stop pending work and delete the reviewed tasks, including any isolated worktrees and branches marked for removal. Set discard_changes only if the user confirmed discarding the previewed edits. Project files stay intact.",
      schema: removal
        .safeExtend({
          discard_changes: z.boolean().default(false),
          repository: z.string().min(1).max(maxPathLength),
          grant_revision: z.uuid().optional(),
        })
        .refine(
          (a) => !a.grant_revision || !a.delete_tasks,
          "Undo and Redo cannot delete task data.",
        ),
      run: ({ repository, ...options }) =>
        c.removeProject(owner, repository, options),
    }),
  };
}
