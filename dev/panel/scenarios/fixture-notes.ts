/**
 * What to check with a fixture task, by its id. `npm run panel:fixtures` prints
 * these. Titles that already say it, such as "Live: thinking", have no note.
 */
export const fixtureNotes: Partial<Record<string, string>> = {
  "preview-audit": "Starts unread",
  "preview-failed":
    "Failed run with a denied permission, a sync error and a partly saved session. Worktree removed, branch kept. Starts unread",
  "preview-question":
    "Pending question with a queue-only composer. Starts unread",
  "preview-stacked-questions":
    "Three questions at once, with single and multiple choices",
  "preview-refactor":
    "Running task with modified, added and deleted files, command tags, incomplete files and a command warning",
  "preview-release": "Worktree removed and branch deleted",
  "preview-queued": "Queued task",
  "preview-starting": "Task that is starting",
  "preview-blocks":
    "Thinking, images, documents, web search, plugin and memory signals",
  "preview-input": "Pending permission request. Starts unread",
  "preview-mcp-tool":
    "Codex MCP tool approval that needs the user, with a short and a long argument",
  "preview-claude-mcp-tool": "MCP tool approval from Claude",
  "preview-edit-permission": "Permission request for an edit",
  "preview-oversized-permission":
    "Permission request too large for the Claude Code pane",
  "preview-command-permission": "Codex command permission",
  "preview-folder-trust": "Grouped Codex folder trust",
  "preview-second-trust": "Second start in a group",
  "preview-project-settings": "Claude project settings and MCP servers",
  "preview-restricted": "Restricted Codex start",
  "preview-continue": "Start after another request saved approval",
  "preview-interrupted":
    "Two turns with a settings change, This turn, recorded changes and clean worktree removal",
  "preview-signals": "Rare SDK signals: Claude notes, info lines and a warning",
  "preview-long":
    "Trimmed timeline, View activity inside and outside the recent window, and custom instructions in Details",
  "preview-many-turns":
    "Many turns, one failed. View activity loads older ones separately",
  "preview-build":
    "60-file diff, listed as 61 because of a rename. Removal asks before discarding changes",
  "preview-profile":
    "Large added files and several pages of diffs and previews",
  "preview-resumed": "Worktree recreated from its branch in a new session",
  "preview-steering":
    "Taken and pending steers, and queued messages, one from the parent",
  "preview-paused":
    "Paused queue with a leftover steer and two messages to reorder, edit or remove",
  "preview-conversation":
    "Turns from the parent and the user, rich Markdown, and changes that outlast later commits",
  "preview-budget": "Cost limit reached",
  "preview-runtime-budget": "Runtime limit reached",
  "preview-long-chat":
    "Long conversation, read partway, so Chat opens at its New divider",
  "preview-live-streaming": "A reply that grows and restarts",
  "preview-live-fast-streaming":
    "1,500 characters a second, to check that Chat follows smoothly",
  "preview-claude-children": "Two Claude children, one finished and one failed",
  "preview-codex-reporting":
    "Codex children, image views, reasoning, web actions, shell output, compaction, file citations and whole-tree deletion",
  "preview-codex-child-plan":
    "A child that finishes during the next turn, and active children above the plan",
  "preview-uncertain-steer":
    "Send again and Don't resend, for a message Codex may have received",
  "preview-crashed-worktree":
    "Claude crash with uncommitted edits: Retry turn, and warnings on removal and deletion",
  "preview-attachments":
    "Every attachment kind and viewer, a missing file, and a follow-up with its own attachments",
  "preview-edit-log":
    "Recorded edits of every kind, with the command warning in both scopes",
  "preview-live-conversation":
    "A 32-second turn that repeats: thinking, two replies, a long command, compaction and a wrap-up question",
  "preview-notes-plain": "Folder without Git",
  "preview-sketch": "Repository without a commit",
  "preview-codex-limited-ask": "Codex permission lowered by managed policy",
  "preview-policy-limited": "Claude mode limited by managed policy",
  "preview-policy-lowered": "Claude reasoning lowered by managed policy",
  "preview-cache-countdown":
    "Prompt cache timer from 2m 30s through its warning to expired",
  "preview-speed-paused": "Claude task whose Fast speed is paused",
  "preview-speed-next": "Codex task that moves to Fast on its next turn",
  "preview-speed-ultrafast": "Finished Codex task at Ultrafast",
  "preview-context-full": "Context at 81%, in the warning color",
  "preview-plan": "3 of 7 steps done",
  "preview-plan-stale": "Stale plan header after a steer",
  "preview-plan-extra": "Every step done while the worker keeps running",
  "preview-plan-unfinished": "Past plan with steps left",
  "preview-plan-done": "Past plan, with no card or row count",
  "preview-wrap-up-recap": "Recap without a question",
  "preview-wrap-up-ask": "An answered question, then the latest with buttons",
  "preview-wrap-up-blocked":
    "Needs input on the row and in the Needs attention filter",
};
