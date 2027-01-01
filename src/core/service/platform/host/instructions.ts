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
4. Follow running tasks with wait_for_tasks and read them with list_messages. Check the file summary on each reply or outcome for edits and recording gaps. Use get_task to locate the workspace when you need to inspect the files. When the user asks what's new, what's next, or what needs them, and you delegated work in this chat, first check list_tasks with mode attention, since tasks change without you. Then go back to wait_for_tasks. If you delegated nothing here, answer as usual without mentioning tasks, unless asked about delegated work, which you always check. Pass conversation_id null only when asked about all projects.
5. Follow pending_response.next_step. Summarize pending_response.effects before asking for project approval. Only the user can grant consent.
6. A finished task stays open. Continue it with send_message. ${panel}`;
}
