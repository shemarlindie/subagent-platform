/** How the extension identifies itself to Codex. Probes should use it too. */
import {
  variableKey,
  workerEnvironment,
} from "../../../../core/service/platform/service/environment.ts";
import { packageVersion } from "../../../../core/service/platform/service/runtime.ts";

const name = "subagent-platform";

/** Sent with `initialize`. */
export const clientInfo = {
  name,
  title: "Subagent Platform",
  version: packageVersion,
};

/** Sent with `thread/start`. Codex accepts it only for new threads. */
export const threadIdentity = { serviceName: name, threadSource: name };

/** The service environment for Codex, without private variables. */
export function codexEnvironment(source: NodeJS.ProcessEnv) {
  return Object.fromEntries(
    Object.entries(workerEnvironment(source)).filter(
      // Codex would use an inherited value in place of `clientInfo.name`.
      ([key]) => variableKey(key) !== "CODEX_INTERNAL_ORIGINATOR_OVERRIDE",
    ),
  );
}
