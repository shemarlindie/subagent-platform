const USER_TOOLS: Record<string, string> = {
  start_task: "app_start_task",
  respond: "app_respond",
  send_message: "app_send_message",
  remove_queued_message: "app_remove_queued_message",
  update_settings: "app_update_settings",
};

/** The app-only tool that runs a shared tool's action with the user's authority. */
export const userToolName = (name: string) => USER_TOOLS[name] ?? name;
