import { realpath } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

import {
  untrustedNetworkPath,
  within,
  withoutUncPrefix,
} from "../../../../core/service/features/workspaces/workspace.ts";
import { entryAt } from "../../../../core/service/platform/filesystem/entry-at.ts";
import { dataDirectory } from "../../../../core/service/platform/service/environment.ts";
import { adminTokenPath } from "../../../../core/service/platform/service/token.ts";
import { overlapsWindowsData } from "../../../../core/service/platform/wsl/windows-folders.ts";
import { scalarText } from "../../../../core/shared/text.ts";

const writeTools = ["Edit", "Write", "NotebookEdit"];
const searchTools = ["Grep", "Glob"];

/**
 * The admin token's real path. With it, a worker could ask the service for a
 * task without the sandbox it runs in.
 */
export async function claudeAdminToken() {
  const { path } = await actualPath(dataDirectory());

  return adminTokenPath(path);
}

/**
 * A deny rule for the token. `//` starts an absolute path, and Claude Code
 * matches Windows paths in their POSIX form, `/c/...`.
 */
export function adminTokenRule(token: string) {
  return `Read(${rulePath(token)})`;
}

/** An absolute path as a rule writes it. */
function rulePath(path: string) {
  const posix = path
    .replace(/^([A-Za-z]):/, (_, drive: string) => `/${drive.toLowerCase()}`)
    .replaceAll("\\", "/");

  return `/${posix}`;
}

type ActualPath = {
  path: string;
  /** False when a write could land elsewhere, such as through a broken link. */
  verified: boolean;
};

/** A path with symlinks resolved. A new file resolves through its folders. */
async function actualPath(path: string): Promise<ActualPath> {
  try {
    return { path: await realpath(path), verified: true };
  } catch {
    const parent = dirname(path);
    if (parent === path) return { path, verified: false };

    const folder = await actualPath(parent);

    const missing = await entryAt(path).then(
      (entry) => !entry,
      () => false,
    );

    return {
      path: join(folder.path, basename(path)),
      verified: folder.verified && missing,
    };
  }
}

/**
 * The path a native file tool's input names, resolved unless it is a network
 * path outside the workspace, the data directory and `trusted`.
 */
async function toolTarget(
  input: Record<string, unknown>,
  workspace: string,
  trusted: string,
): Promise<ActualPath> {
  const path = scalarText(
    input.file_path ?? input.notebook_path ?? input.path,
    workspace,
  );

  const target = withoutUncPrefix(resolve(workspace, path));

  return untrustedNetworkPath(target, [workspace, dataDirectory(), trusted])
    ? { path: target, verified: false }
    : actualPath(target);
}

/** Folders the worker reads and must not change. */
export type ReadOnlyFolders = { attachments: string; publishedVisuals: string };

/** Managed policy can drop deny rules. Check the native file tool's resolved target once. */
export async function deniedFileAccess(
  token: string,
  readOnly: ReadOnlyFolders,
  tool: string,
  input: Record<string, unknown>,
  workspace: string,
) {
  const writes = writeTools.includes(tool);
  const search = searchTools.includes(tool);
  if (tool !== "Read" && !writes && !search) return;
  const { path: target } = await toolTarget(input, workspace, dirname(token));

  if (search ? within(target, token) : target === token) {
    return "The admin token is off limits";
  }

  if (await overlapsWindowsData(target)) {
    return "Subagent Platform's data on Windows is off limits";
  }

  if (writes && within(readOnly.attachments, target)) {
    return "Task attachments are read-only";
  }

  if (writes && within(readOnly.publishedVisuals, target)) {
    return "Published visuals are read-only. Write a new file to the staging folder and show it.";
  }

  return undefined;
}

/**
 * Whether a file tool certainly writes in the visual staging folder. Plan mode
 * asks for every write despite an allow rule.
 */
export async function writesStaging(
  staging: string,
  tool: string,
  input: Record<string, unknown>,
  workspace: string,
) {
  if (!writeTools.includes(tool)) return false;
  const { path, verified } = await toolTarget(input, workspace, staging);

  return verified && within(staging, path);
}

/**
 * Edit and Write rules for a folder's files. Claude Code's sandbox applies
 * the Edit rule to every program.
 */
export function folderRules(folder: string) {
  const files = `${rulePath(folder)}/**`;

  return [`Edit(${files})`, `Write(${files})`];
}
