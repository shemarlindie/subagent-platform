import type { LaunchSettings } from "../runtime/task-server.ts";
import { codexEnvironment } from "./client-identity.ts";

/** Use the native CLI environment for both discovery and task execution. */
export function launchSettings(
  path: string,
  env: NodeJS.ProcessEnv,
  integrations = false,
): LaunchSettings {
  return {
    executable: path,
    env: codexEnvironment(env),
    args: integrations
      ? []
      : [
          "--disable",
          "plugins",
          "--disable",
          "hooks",
          "--disable",
          "apps",
          "--disable",
          "remote_plugin",
          "-c",
          "features.connectors=false",
          "-c",
          "features.codex_hooks=false",
        ],
  };
}
