import type { ProviderCommand } from "../../../src/core/shared/providers/types.ts";
import type { Task } from "../../../src/core/shared/tasks/model.ts";
import { fixtureCommands } from "../../service/fixture-provider-metadata.ts";
import { previewCodexWorker } from "./about.ts";
import { previewClaudeWorker } from "./preview-claude-worker.ts";
import type { PreviewOptions } from "./tools.ts";

const codexCommands: ProviderCommand[] = [
  {
    name: "compact",
    description: "Summarize the current task conversation",
    aliases: [],
    argument_hint: "",
    builtin: true,
  },
  {
    name: "review-plan",
    description: "Review the project plan against the code",
    aliases: [],
    argument_hint: "",
    builtin: false,
  },
];

/** A task's slash commands, without those the service leaves out because tasks refuse them. */
export const previewCommands = (task: Task | undefined) =>
  task?.provider === "codex"
    ? codexCommands
    : fixtureCommands.filter(
        ({ name }) => !["clear", "color", "model"].includes(name),
      );

/** The models a task's next turn is offered. */
export function previewTaskModels(
  options: PreviewOptions,
  task: Task | undefined,
) {
  if (task?.provider === "codex") {
    return options.signedOut ? [] : previewCodexWorker.models;
  }

  const worker = previewClaudeWorker(options, task?.repository);

  return "models" in worker ? worker.models : [];
}
