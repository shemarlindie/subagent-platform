import type { Task } from "../../../src/core/shared/tasks/model.ts";
import {
  at,
  settingOptions,
  taskBase,
  timestamps,
} from "./scenario-context.ts";
import { begin, Timeline } from "./timeline.ts";

const pausedTask = new Timeline("preview-speed-paused", at(260), 2700);
begin(pausedTask, ["Grep", "Read"]);
pausedTask.say("Reading the export job before I change its batch size.");

const nextTask = new Timeline("preview-speed-next", at(262), 2750);
nextTask.say("Checking which fixtures the importer tests share.");

const ultrafastReply = "Renamed the three helpers and updated their callers.";
const ultrafastTask = new Timeline("preview-speed-ultrafast", at(264), 2800);
ultrafastTask.say(ultrafastReply);

export const speedTimelines = [pausedTask, nextTask, ultrafastTask];

const codex = {
  ...taskBase,
  provider: "codex",
  worker_profile: "implementer",
  model: "gpt-6.3-astra",
  reasoning_effort: "medium",
} satisfies Partial<Task>;

const codexOptions = {
  permission_profile: "auto",
  approval_decider: "user",
};

export const speedTasks: Task[] = [
  {
    ...taskBase,
    id: "preview-speed-paused",
    title: "Tune the export batch size",
    description: "Find a batch size that keeps the export under a minute.",
    status: "running",
    model: "opus",
    speed: "fast",
    provider_options: {
      claude: {
        ...settingOptions().claude,
        speed: { turn: 1, speed: "fast", paused: true },
      },
    },
    ...timestamps(260, 2),
  },
  {
    ...codex,
    id: "preview-speed-next",
    title: "Split the importer fixtures",
    description: "Give each importer test its own fixture.",
    status: "running",
    speed: "fast",
    speed_from_turn: 2,
    provider_options: {
      codex: { ...codexOptions, speed: { turn: 1, speed: "standard" } },
    },
    ...timestamps(262, 2),
  },
  {
    ...codex,
    id: "preview-speed-ultrafast",
    title: "Rename the date helpers",
    description: "Rename the date helpers to match the new module.",
    status: "completed",
    speed: "ultrafast",
    provider_options: {
      codex: { ...codexOptions, speed: { turn: 1, speed: "ultrafast" } },
    },
    runtime_ms: 21000,
    ...timestamps(264, 1),
  },
];
