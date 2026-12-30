import type { Task } from "../../../src/core/shared/tasks/model.ts";
import {
  at,
  settingOptions,
  taskBase,
  timestamps,
  worktree,
} from "./scenario-context.ts";
import { begin, Timeline } from "./timeline.ts";

export const uncertainDeliveryTask: Task = {
  ...taskBase,
  id: "preview-uncertain-steer",
  title: "Review the release summary",
  description: "Review the release summary.",
  provider: "codex",
  workspace: "/demo/worktrees/release-summary",
  session_id: "fixture-native-session",
  model: "gpt-6-luna",
  reasoning_effort: "low",
  provider_options: {
    codex: {
      permission_profile: "ask",
      approval_decider: "parent_agent",
      subagents: true,
      effective: {
        home: "/demo/.codex",
        permission_profile: "read-only",
        model: "gpt-6-luna",
        effort: "low",
        subagents: false,
      },
    },
  },
  status: "failed",
  queue_paused: true,
  queue: [
    {
      id: "uncertain",
      from: "user",
      message: "Check the release notes first.",
      delivery: "steer",
      recorded: true,
      submission: "uncertain",
    },
    {
      id: "later",
      from: "user",
      message: "Then review the examples.",
      delivery: "queue",
    },
  ],
  ...timestamps(118, 1),
};

const crashError =
  "Claude exited unexpectedly. A command may still be running in this worktree.";

export const crashedWorktreeTask: Task = {
  ...taskBase,
  id: "preview-crashed-worktree",
  title: "Rename the session store",
  description: "Rename SessionStore to SessionRegistry and update its callers.",
  worker_profile: "implementer",
  ...worktree("preview-crashed-worktree"),
  status: "failed",
  error: crashError,
  error_code: "execution_lost",
  retry_pending: true,
  queue_paused: true,
  runtime_ms: 42000,
  ...timestamps(120, 2),
};

export const crashedWorktree = new Timeline(
  crashedWorktreeTask.id,
  at(120),
  17500,
);

begin(crashedWorktree, ["Read", "Edit", "Bash"]);
crashedWorktree.toolStart("Bash", { command: "npm run build -- --watch" });

crashedWorktree.add("task.turn_ended", {
  turn: 1,
  outcome: "failed",
  runtime_ms: 42000,
  cost_usd: 0.12,
});

crashedWorktree.add("task.failed", {
  error: crashError,
  error_code: "execution_lost",
});

export const interrupted = new Timeline("preview-interrupted", at(20), 800)
  .add("task.queued")
  .add("task.started", { turn: 1 })
  .add("task.control_requested", { status: "interrupted" })
  .add("task.turn_ended", {
    turn: 1,
    outcome: "interrupted",
    runtime_ms: 70000,
    cost_usd: 0,
  })
  .add("task.interrupted")
  .add("task.instruction", {
    message_id: "msg_preview_interrupted_1",
    message: "Keep keyboard navigation unchanged.",
    from: "parent",
    delivery: "steer",
  })
  .add("task.queued")
  .add("task.session_started", { reason: "project_settings" })
  .add("task.started", { turn: 2 })
  .add("task.turn_ended", {
    turn: 2,
    outcome: "interrupted",
    runtime_ms: 55000,
    cost_usd: 0,
  })
  .add("task.interrupted", { reason: "service_restart" });

export const interruptedTask: Task = {
  ...taskBase,
  id: "preview-interrupted",
  title: "Tighten the task inspector layout",
  description:
    "Improve the task inspector layout while preserving keyboard navigation and narrow-panel behavior.",
  worker_profile: "implementer",
  provider_options: settingOptions(),
  status: "interrupted",
  turn: 2,
  runtime_ms: 125000,
  ...worktree("preview-interrupted"),
  ...timestamps(20, 2),
};
