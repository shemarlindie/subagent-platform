import { openingListProject } from "../../../src/core/shared/panel/panel-contract.ts";
import { readFields } from "../../../src/core/shared/tasks/task-list.ts";
import { previewTasks } from "./fixtures.ts";
import { missingTaskFolder, projectsWith } from "./project-scenarios.ts";
import { lightList, listed, newestFirst } from "./task-list-tools.ts";
import type { PreviewOptions } from "./tools.ts";
import { previewReadState } from "./unread-tools.ts";

const tasksOf = (options: PreviewOptions) =>
  options.data?.tasks ?? previewTasks;

/**
 * The path of a file URI directory hint; plain paths are ignored, as on the
 * server. Fixtures cannot run git, so a path with whitespace (usually two
 * paths typed into one field) stands in for a directory with no Git root.
 */
function directoryPath(directory: unknown) {
  if (typeof directory !== "string") return undefined;

  try {
    const url = new URL(directory);
    const path = decodeURIComponent(url.pathname);

    return url.protocol === "file:" && !/\s/.test(path) ? path : undefined;
  } catch {
    return undefined;
  }
}

/** A chat supplies its own default revision only when it has one eligible checkout. */
function chatCheckout(
  conversation: string | null,
  options: PreviewOptions,
  projects: ReturnType<typeof projectsWith>,
) {
  const history = conversation
    ? tasksOf(options).filter(
        (task) =>
          listed(task, { conversation_id: conversation }) &&
          !missingTaskFolder(task) &&
          projects.some((row) => row.repository === task.repository),
      )
    : [];

  return new Set(history.map((task) => task.repository)).size === 1
    ? newestFirst(history)[0]
    : undefined;
}

/** An explicit repository wins over the host directory, then chat history. */
function resolveCheckout(
  args: Record<string, unknown>,
  options: PreviewOptions,
) {
  const target = tasksOf(options).find((task) => task.id === args.task_id);

  const directory =
    args.task_id === undefined && !args.repository
      ? directoryPath(args.host_directory)
      : undefined;

  const projects = projectsWith(options);

  const host = projects.find(
    ({ repository, missing }) =>
      !missing &&
      (directory === repository || directory?.startsWith(repository + "/")),
  );

  const conversation =
    args.conversation_id === null
      ? null
      : ((args.conversation_id as string | undefined) ??
        target?.conversation_id ??
        null);

  const source =
    target ??
    (!args.repository && !host
      ? chatCheckout(conversation, options, projects)
      : undefined);

  const repository =
    (args.repository as string | undefined) ??
    (host?.kind === "parent" ? directory : host?.repository) ??
    source?.repository;

  const project = target
    ? target.project
    : projects.find((row) => row.repository === repository)?.project;

  const candidate =
    host || args.conversation_id === null ? undefined : directory;

  return { target, source, project, repository, candidate, conversation };
}

/** Mirror resolvePanelContext without filesystem or Git access. */
export function panelContext(
  args: Record<string, unknown>,
  options: PreviewOptions,
) {
  const { target, source, project, repository, candidate, conversation } =
    resolveCheckout(args, options);

  return {
    ...(candidate && candidate !== repository
      ? {
          panel_project_candidate: {
            repository: candidate,
            auto_register: options.autoRegisterChatProject ?? true,
          },
        }
      : {}),
    panel_scope: {
      conversation_id: conversation,
      // A missing checkout's old path would exclude its own task.
      ...(repository && project !== null
        ? {
            repository,
            ...(project && { project }),
            // An explicit revision wins; otherwise reuse the source task's.
            revision:
              (args.revision as string | undefined) ??
              (source?.repository === repository ? source.revision : "HEAD"),
          }
        : {}),
    },
    ...(target && { panel_selection: { task_id: target.id, tab: "chat" } }),
  };
}

/** Mirrors delegationPanel's open: the context plus the tasks in scope, with their read state. */
export function openPanel(
  args: Record<string, unknown>,
  options: PreviewOptions,
) {
  const context = panelContext(args, options);
  const project = openingListProject(context.panel_scope);
  const include = [context.panel_selection?.task_id];

  return {
    conversation_id: context.panel_scope.conversation_id,
    ...context,
    ...(!options.deferTaskList
      ? lightList(
          newestFirst(tasksOf(options))
            .filter((task) =>
              listed(task, {
                conversation_id: context.panel_scope.conversation_id,
                project,
                include,
              }),
            )
            .map((task) => {
              const read = previewReadState(task.id);

              return {
                ...task,
                ...readFields(read),
                last_activity: read.last_activity,
              };
            }),
          { include },
        )
      : {}),
  };
}
