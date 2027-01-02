/** What every host's MCP server tells the parent agent about delegating work. */
export const serverInstructions = `Delegate work to background Claude and Codex workers. Start, follow, message, stop, and organize tasks, answer workers' questions, check models, usage, and approved projects, and change Subagent Platform settings.
Call wait_for_tasks until the tasks you start finish. Never guess a project path. Only the user can approve a project.
If the user asks what's new, what's next, or what needs them, check list_tasks with mode attention if you delegated work in this chat. Otherwise, leave tasks out.`;
