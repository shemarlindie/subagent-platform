/** Correlation, project defaults and selection returned when opening the panel. */
export interface PanelOutput {
  conversation_id?: string | null;
  panel_scope: {
    conversation_id: string | null;
    repository?: string;
    project?: string;
    revision?: string;
  };
  /** A display-only approval request, independent of the chat and task defaults. */
  review_project?: string;
  panel_project_candidate?: {
    repository: string;
    /** Absent when the folder couldn't be read. */
    git?: "ready" | "no_commits" | "none";
    auto_register: boolean;
  };
  panel_selection?: { task_id: string; tab: "chat" };
  tasks?: Record<string, unknown>[];
  /** Completed tasks the user has read that `tasks` leaves out, by project. */
  read_completed?: Record<string, number>;
}

/** A Codex chat lists every project, even when New task has a checkout. */
export const openingListProject = (scope: PanelOutput["panel_scope"]) =>
  scope.conversation_id ? undefined : (scope.project ?? scope.repository);

/** A task link can resolve a different chat from the host supplying the folder. */
export function acceptsHostDirectory(
  args: Record<string, unknown>,
  session?: string,
) {
  const conversation = args.conversation_id;

  return (
    args.task_id === undefined &&
    args.host_directory === undefined &&
    conversation !== null &&
    (!session || conversation === undefined || conversation === session)
  );
}
