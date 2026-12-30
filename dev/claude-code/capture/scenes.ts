// A thread can open on a task or on the list itself when it has no tasks.
const list = [
  { wait: "list-manage", absent: "Loading tasks…", back: "task-back" },
];

export const openManage = [...list, "list-manage"];

// Keys navigate to fixture views. Wait for data that can arrive after navigation.
export function captureScenes(global: boolean) {
  return {
    task: [
      ...(global ? ["task-preview-stacked-questions"] : []),
      { wait: "question-step-0", absent: "Loading messages…" },
    ],
    // Desk states, each on its own fixture task (sceneTask).
    running: [{ wait: "plan", absent: "Loading messages…" }],
    permission: [
      {
        wait: "permission:preview-command-permission-request-allow",
        absent: "Loading messages…",
      },
    ],
    oversized: [{ wait: "copy-path" }],
    limit: [{ wait: "budget:preview-budget:cost-apply" }],
    answered: [
      { wait: "permission:preview-request-allow" },
      "permission:preview-request-allow",
      { wait: "request-result" },
    ],
    "wrap-up": [{ wait: "Claude Code answers this from chat." }],
    list,
    // This completed task is outside the first page until the search read arrives.
    search: [
      ...list,
      "search-tasks",
      { wait: "task-search", submit: "production build" },
      "task-preview-profile",
      { wait: "conversation" },
      { wait: "Profile the production build", absent: "Loading messages…" },
    ],
    chat: [
      "conversation",
      { wait: "Conversation turn", absent: "Loading messages…" },
    ],
    files: [
      "conversation",
      { wait: "5 known files", absent: "Loading messages…" },
    ],
    worker: ["worker", { wait: "worker-compact" }],
    manage: [...openManage, { wait: "manage-archived" }],
    finished: [{ wait: "task-read", absent: "Loading messages…" }],
    // Archive a finished task first. The fixture's other archives are in other projects.
    archived: [
      "menu-task",
      "task-archive",
      { wait: "list-manage" },
      "list-manage",
      "manage-archived",
      { wait: "unarchive-preview-codex-reporting", absent: "Loading…" },
    ],
    settings: [
      ...openManage,
      "manage-settings",
      "settings-task",
      { wait: "setting-task-worktree_branch_prefix" },
    ],
  };
}

const SCENE_TASKS: Record<string, string> = {
  files: "preview-edit-log",
  chat: "preview-plan",
  worker: "preview-plan",
  running: "preview-plan",
  permission: "preview-command-permission",
  oversized: "preview-oversized-permission",
  limit: "preview-budget",
  answered: "preview-input",
  "wrap-up": "preview-wrap-up-ask",
  finished: "preview-codex-reporting",
  archived: "preview-codex-reporting",
};

export const sceneTask = (scene: string) => SCENE_TASKS[scene];
