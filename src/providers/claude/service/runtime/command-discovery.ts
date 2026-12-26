import type { query, SlashCommand } from "@anthropic-ai/claude-agent-sdk";

import { KeyedReads } from "../../../../core/service/features/providers/keyed-reads.ts";
import { logEvent } from "../../../../core/service/platform/logging/logger.ts";
import type { ProviderCommand } from "../../../../core/shared/providers/types.ts";
import { taskFolder, type Task } from "../../../../core/shared/tasks/model.ts";
import { readClaudeTaskOptions } from "../../shared/task-options.ts";
import type { ClaudeCli } from "../configuration/executable.ts";
import { withReadSession } from "./session-reads.ts";

/**
 * One row per name. A name both Claude Code and a skill use runs Claude
 * Code's command, so that row wins.
 */
function commandsByName(commands: SlashCommand[]): ProviderCommand[] {
  const byName = new Map<string, SlashCommand>();

  for (const command of commands) {
    if (!byName.has(command.name) || command.builtin) {
      byName.set(command.name, command);
    }
  }

  return [...byName.values()].map((c) => ({
    name: c.name,
    description: c.description,
    argument_hint: c.argumentHint,
    aliases: c.aliases ?? [],
    builtin: !!c.builtin,
  }));
}

/**
 * The commands a task's session offers, including its project's skills, read
 * in the task's folder by a session without a turn. Each folder and
 * settings choice keeps its own cached list.
 */
export class ClaudeCommands {
  private reads = new KeyedReads<ProviderCommand[]>("provider.commands_failed");

  constructor(
    private launch: typeof query,
    private cli: Pick<ClaudeCli, "executable">,
  ) {}

  list(task: Task) {
    const cwd = taskFolder(task);
    const { claude_code_settings } = readClaudeTaskOptions(task).claude_policy;

    const root =
      claude_code_settings && task.repository !== cwd
        ? task.repository
        : undefined;

    const key = JSON.stringify([cwd, root, claude_code_settings]);

    return this.reads.get(key, () =>
      this.discover(cwd, claude_code_settings, root),
    );
  }

  private async discover(
    cwd: string,
    useSettings: boolean,
    projectConfigRoot?: string,
  ) {
    const started = performance.now();

    const found = await withReadSession(
      this.launch,
      useSettings,
      {
        pathToClaudeCodeExecutable: await this.cli.executable(),
        cwd,
        ...(projectConfigRoot && { projectConfigRoot }),
      },
      (session) => session.supportedCommands(),
    );

    const commands = commandsByName(found);

    logEvent("info", "provider.commands_read", {
      duration_ms: performance.now() - started,
      count: commands.length,
    });

    return commands;
  }
}
