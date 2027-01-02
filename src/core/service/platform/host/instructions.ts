/** What every host's MCP server tells the parent agent about delegating work. */
export function serverInstructions(additionalTools: boolean) {
  const actions = additionalTools
    ? "Start, follow, message, stop, and organize tasks, answer workers' questions, check models, usage, and approved projects, and change Subagent Platform settings."
    : "Start, follow, message, stop, and archive tasks, answer workers' questions, and check models and approved projects.";

  return [
    `Delegate work to background Claude and Codex workers. ${actions}`,
    "Call wait_for_tasks until the tasks you start finish. Never guess a project path. Only the user can approve a project.",
    "If the user asks what's new, what's next, or what needs them, check list_tasks with mode attention if you delegated work in this chat. Otherwise, leave tasks out.",
    ...(additionalTools
      ? []
      : [
          "For the rest, the user can use the Delegated Work panel or turn on Additional chat tools in its settings.",
        ]),
  ].join("\n");
}
