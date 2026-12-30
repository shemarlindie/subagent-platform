/**
 * The delegation workflow every host's MCP servers give the parent agent,
 * opening with what the host delegates to by default and ending with how to
 * open the panel. `project` replaces the step that resolves the repository.
 */
export function serverInstructions(
  summary: string,
  panel: string,
  project = "Pass start_task the absolute project path from get_current_project, list_projects or the user's request. Never guess a path. Tool arguments never grant access. If the chat project needs approval, follow next_step.",
) {
  return `${summary}
1. ${project}
2. Call list_workers with the repository when known. If a provider is not ready, report readiness.message to the user instead of retrying. Use the reviewer profile for review requests.
3. Call start_task with the user's full request in description. Omit workspace_strategy to use the saved default. Use current_repo for the current checkout including uncommitted changes, or worktree for isolated or parallel edits from a committed revision. If a worktree is unavailable, report the failure and preserve the requested isolation.
4. Supervise with list_messages. Check the file summary on each reply or outcome for edits and recording gaps. Use get_task to locate the workspace when you need to inspect the files.
5. Follow pending_response.next_step. Summarize pending_response.effects before asking for project approval. Only the user can grant consent. If confirmation is unavailable, follow the panel directions for project_access or use Needs you for project_review.
6. A finished task stays open. Continue it with send_message. ${panel}`;
}
