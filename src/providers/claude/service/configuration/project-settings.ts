import { createHash } from "node:crypto";
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { z } from "zod";

import type {
  ProjectContext,
  ProviderProjectSettings,
} from "../../../../core/service/features/providers/project-settings.ts";
import {
  git,
  gitBytes,
} from "../../../../core/service/features/workspaces/git.ts";
import { readRegularFile } from "../../../../core/service/platform/filesystem/regular-file.ts";
import { claudeSettingsSchema } from "../../shared/settings.ts";
import { readClaudeTaskOptions } from "../../shared/task-options.ts";

const maxBytes = 1024 * 1024;

/** Only a missing initial entry counts as absent. Later failures stop comparison. */
async function readSource(path: string) {
  const entry = await lstat(path, { bigint: true }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    },
  );

  if (!entry) return;

  const text = await readRegularFile(path, entry, maxBytes, "canonical");

  if (text === undefined) {
    throw new Error(`Verify the Claude settings file at ${path}.`);
  }

  return text;
}

/** Read the exact blob without checking it out or invoking a Git filter. */
async function atRevision(root: string, commit: string, file: string) {
  const entry = await git(root, ["ls-tree", "-z", commit, "--", file]);
  if (!entry) return;

  if (!/^100[0-7]{3} blob /.test(entry)) {
    throw new Error(`Verify ${file} in the selected revision.`);
  }

  return (
    await gitBytes(
      root,
      ["cat-file", "blob", commit + ":" + file],
      maxBytes,
      5000,
    )
  ).toString("utf8");
}

function checked(raw: string | undefined, file: string) {
  if (raw === undefined) return {};

  try {
    return z.record(z.string(), z.unknown()).parse(JSON.parse(raw));
  } catch {
    throw new Error(
      `Claude settings in ${file} could not be verified. Check the JSON and retry.`,
    );
  }
}

/** The SDK can return partial merged settings. Compare both actual files before selecting a root. */
async function differingSettings({
  repository,
  workspace,
  commit,
}: ProjectContext) {
  if (!workspace) return;
  const differences = [];

  for (const file of [".claude/settings.json", ".claude/settings.local.json"]) {
    const sourcePath = join(repository, file);
    const workspacePath = join(workspace, file);
    const source = checked(await readSource(sourcePath), sourcePath);

    const other = checked(
      commit
        ? await atRevision(repository, commit, file)
        : await readSource(workspacePath),
      workspacePath,
    );

    if (Object.keys(other).length && !isDeepStrictEqual(source, other)) {
      differences.push([file, source, other]);
    }
  }

  return differences.length
    ? createHash("sha256").update(JSON.stringify(differences)).digest("hex")
    : undefined;
}

function localApprovalPause(settings: unknown) {
  const { claude_code_settings, user_mcp } =
    claudeSettingsSchema.parse(settings);

  if (!claude_code_settings) return "settings";

  return user_mcp ? undefined : "servers";
}

/** Apply local approvals to Claude discovery and execution. */
export function claudeProjectSettings(
  clear: () => void,
): ProviderProjectSettings {
  return {
    localApprovalPause,
    async inspect(context) {
      const { repository, approval } = context;

      const paused = localApprovalPause(context.settings);
      const enabled = paused !== "settings";
      const settings = enabled && !!approval;

      return {
        source: approval?.repository ?? context.main ?? repository,
        settings,
        servers: !paused && !!approval?.servers,
        settings_off: !enabled,
        offer_servers: !paused,
        review: enabled && !approval ? "allow" : undefined,
        exception: enabled ? await differingSettings(context) : undefined,
      };
    },
    apply(task, scope) {
      const options = readClaudeTaskOptions(task);
      options.claude_policy.claude_code_settings = scope.settings;
      options.claude_policy.user_mcp = scope.servers;
      task.provider_options = { claude: options };
    },
    clear,
  };
}
