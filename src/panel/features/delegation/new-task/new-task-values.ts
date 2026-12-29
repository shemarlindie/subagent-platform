import { projectKey } from "../../../../core/shared/projects/project-key.ts";
import type { NewTaskState } from "../../../app/state/types.ts";
import { projectApproved, scopedProject } from "../../projects/selectors.ts";
import {
  delegateInitialValues,
  type DelegateFormState,
} from "../delegate-initial-values.ts";
import type { DelegateValues } from "../delegate-values.ts";
import { soleCheckout, taskProjects } from "../delegation.ts";

/** The session-memory entry that keeps the composer's draft, one per chat. */
export function newTaskSessionId(conversation?: string) {
  return conversation ?? "draft";
}

/** A draft's first line, which stands in for the title until the task starts. */
export function draftTitle(description = "") {
  return description.trim().split("\n")[0] ?? "";
}

/** Projects a composed task can target. */
export function newTaskProjects(state: DelegateFormState) {
  const group = scopedProject(state);

  const choices = taskProjects(state).filter(
    (row) => row.kind === "repository" && (!group || projectKey(row) === group),
  );

  // A scoped checkout can be approved through its parent alone.
  const { repository, project } = state;

  if (
    repository &&
    projectApproved(state.projects, repository) &&
    !state.projects.some((row) => row.repository === repository)
  ) {
    choices.unshift({ repository, project, kind: "repository" });
  }

  return choices;
}

/**
 * Start with the same task defaults as Advanced and the scoped or sole checkout.
 */
export function newTaskInitialValues(
  newTask: NewTaskState,
  state: DelegateFormState,
  projects: ReturnType<typeof newTaskProjects>,
): DelegateValues {
  const repository = state.repository ?? soleCheckout(state, projects);

  return delegateInitialValues({
    dialog: {
      kind: "delegate",
      ...newTask,
      revision: state.scopeKnown ? state.revision : "HEAD",
      ...(repository ? { repository } : {}),
    },
    scope: state,
    draft: {},
  });
}

/**
 * The composer's choices as the Advanced task dialog's draft. Pending defaults
 * are placeholders, so they stay out and Advanced fills them from its reads.
 */
export const advancedDraft = (
  values: DelegateValues,
  permissionKnown: boolean,
) => ({
  description: values.description,
  model: values.model,
  speed: values.speed,
  ...(values.repository ? { repository: values.repository } : {}),
  ...(values.profile ? { profile: values.profile } : {}),
  ...(values.reasoning_effort
    ? { reasoning_effort: values.reasoning_effort }
    : {}),
  ...(permissionKnown && {
    permission_mode: values.permission_mode,
    permission_provider: values.permission_provider,
  }),
});
