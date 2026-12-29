// Development scripts load this module in plain Node, so it imports only Node
// built-ins.
import { homedir } from "node:os";
import { join, resolve, win32 } from "node:path";

/** Use the system host even when a desktop client supplies a limited PATH. */
export const windowsPowerShell = win32.join(
  process.env.SystemRoot ?? "C:\\Windows",
  "System32/WindowsPowerShell/v1.0/powershell.exe",
);

const prefix = "SUBAGENT_PLATFORM_";

/** Settings documented for users. */
type Setting =
  | "ALLOWED_ROOTS"
  | "CLAUDE_PATH"
  | "CONCURRENCY"
  | "DATA"
  | "FULL_EVENTS"
  | "IDLE_GRACE_MS"
  | "LOG_LEVEL"
  | "ORIGIN"
  | "TOKEN"
  | "URL";

/** Reads a documented setting. */
export function setting(name: Setting, env: NodeJS.ProcessEnv = process.env) {
  return env[prefix + name];
}

/** Unsets a documented setting. */
export function clearSetting(name: Setting) {
  delete process.env[prefix + name];
}

/** A variable name as the platform matches it. Windows ignores case. */
export const variableKey = (name: string, platform = process.platform) =>
  platform === "win32" ? name.toUpperCase() : name;

/** Whether a variable belongs to the service. */
export function isServiceVariable(name: string, platform = process.platform) {
  return variableKey(name, platform).startsWith(prefix);
}

/** Pass host variables to workers without exposing service settings or its listener port. */
export function workerEnvironment(
  source: NodeJS.ProcessEnv,
  platform = process.platform,
) {
  return Object.fromEntries(
    Object.entries(source).filter(
      ([name, value]) =>
        value !== undefined &&
        variableKey(name, platform) !== "PORT" &&
        !isServiceVariable(name, platform),
    ),
  );
}

/** Resolve the configured path relative to the caller's working directory. */
export function dataDirectory(env: NodeJS.ProcessEnv = process.env) {
  const configured = setting("DATA", env);

  return configured
    ? resolve(configured)
    : join(homedir(), ".local", "share", "subagent-platform");
}
