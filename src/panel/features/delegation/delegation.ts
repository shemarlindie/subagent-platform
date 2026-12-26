import {
  taskProvider,
  type TaskTarget,
} from "../../../core/shared/settings/model-defaults.ts";
import { selectedTask } from "../../app/state/selectors.ts";
import type {
  Defaults,
  Project,
  Snapshot,
  Worker,
} from "../../app/state/types.ts";
import { projectApproved } from "../projects/selectors.ts";
import type { DelegateValues } from "./delegate-values.ts";

/** Says where a thread panel's new task goes. Hosts don't share the thread's name. */
export const THREAD_TASK_NOTE =
  "This task will be linked to this conversation.";

/** The snapshot fields that decide which projects a task can target. */
export const PROJECT_TARGET_FIELDS = [
  "projects",
  "projectCandidate",
  "projectCandidateAuto",
  "projectCandidateGit",
] as const;

type ProjectTargetState = Pick<
  Snapshot,
  (typeof PROJECT_TARGET_FIELDS)[number] | "repository" | "chatProject"
>;

/** Registered projects plus the chat's project when starting a task may add it. */
export function taskProjects(state: ProjectTargetState) {
  let { projects } = state;

  // Preserve the memoized project field's options when nothing is missing.
  if (projects.some((row) => row.missing)) {
    projects = projects.filter((row) => !row.missing);
  }

  // A revoked launch target must not become an automatic registration again.
  const candidate =
    state.projectCandidateAuto && state.projectCandidate !== state.repository
      ? state.projectCandidate
      : undefined;

  return candidate &&
    !projects.some((project) => project.repository === candidate)
    ? [
        ...projects,
        {
          repository: candidate,
          kind: "repository",
          git: state.projectCandidateGit,
          pending: true,
        },
      ]
    : projects;
}

/** A project's Git state, when the service could read it. */
export const projectGit = (state: ProjectTargetState, repository?: string) =>
  taskProjects(state).find((project) => project.repository === repository)?.git;

export interface TaskWorker {
  provider: string;
  profile: string;
  info?: Worker;
}

export function workerFor(
  provider: string,
  profile: string,
  workers: Worker[],
): TaskWorker {
  return {
    provider,
    profile,
    info: workers.find((worker) => worker.provider === provider),
  };
}

/** Whether the task's provider offers its profile and can start it. */
export const workerReady = ({ info, profile }: TaskWorker) =>
  Boolean(info?.profiles.includes(profile)) && info?.readiness?.ready !== false;

/** Every worker profile once, since a profile runs on any provider. */
export const workerProfiles = (workers: Worker[]) => [
  ...new Set(workers.flatMap((worker) => worker.profiles)),
];

/**
 * Place a task using its draft and the project’s catalog. The provider stays
 * blank until settings load and a profile is chosen.
 */
function taskWorker(
  defaults: Defaults | undefined,
  workers: Worker[],
  target: TaskTarget,
) {
  const provider =
    defaults && target.profile
      ? taskProvider(
          defaults,
          target,
          workers,
          workers.map((worker) => worker.provider),
        )
      : "";

  return workerFor(provider, target.profile, workers);
}

type DraftTarget = Pick<DelegateValues, "profile" | "model">;

/**
 * The worker an Advanced dialog draft runs on. Its model is the task's own,
 * so a blank one inherits the profile's saved model.
 */
export const advancedWorker = (
  { profile, model }: DraftTarget,
  defaults: Defaults | undefined,
  workers: Worker[],
) => taskWorker(defaults, workers, { profile, model: model.trim() });

/**
 * The worker a composer draft runs on. Its chips edit the profile's model,
 * so the draft's model stands in for the saved one, saved or not.
 */
export const composerWorker = (
  { profile, model }: DraftTarget,
  defaults: Defaults | undefined,
  workers: Worker[],
) => taskWorker(defaults, workers, { profile, profileModel: model });

/** A single listed checkout is a default only when there is no competing target. */
export function soleCheckout(state: ProjectTargetState, choices: Project[]) {
  const [only, another] = choices;
  if (!only || another || only.pending) return;

  // An unavailable chat folder needs a choice. Parent grants can cover unlisted checkouts.
  if (
    state.chatProject !== undefined &&
    (state.repository ||
      state.projectCandidate ||
      state.projects.some((row) => row.kind === "parent"))
  ) {
    return;
  }

  return only.repository;
}

/** Resolve defaults without treating an automatically highlighted task as project intent. */
export function delegationTarget(state: Snapshot, explicitSelection: boolean) {
  const projects = taskProjects(state);

  const { repository, revision, chatProject } = state;

  if (repository && projectApproved(projects, repository)) {
    return { repository, revision };
  }

  if (explicitSelection && chatProject === undefined) {
    const task = selectedTask(state);

    if (task && projectApproved(projects, task.repository)) {
      return { repository: task.repository, revision: task.revision };
    }
  }

  const choices = projects.filter((project) => project.kind === "repository");

  return { repository: soleCheckout(state, choices), revision: "HEAD" };
}
