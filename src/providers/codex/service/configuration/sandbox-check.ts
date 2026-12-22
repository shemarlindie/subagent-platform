import { z } from "zod";

import { CachedRead } from "../../../../core/service/features/providers/cached-read.ts";
import { within } from "../../../../core/service/platform/timeout.ts";
import type { ProviderMetadata } from "../../../../core/shared/providers/metadata.ts";
import {
  codexMetadata,
  codexMetadataWithoutSandbox,
} from "../../shared/metadata.ts";
import type { AppServerClient } from "../runtime/app-server-client.ts";
import { listEntries } from "../runtime/list-entries.ts";
import { withTaskServer, type LaunchSettings } from "../runtime/task-server.ts";
import type { CodexDiscovery } from "./discovery.ts";
import { integrationConfig } from "./integrations.ts";
import { featureEntry, preferMxc } from "./managed-features.ts";
import { readRequirements } from "./managed-policy.ts";

async function configured(client: AppServerClient) {
  const { status } = z
    .object({ status: z.string() })
    .parse(await client.request("windowsSandbox/readiness", {}));

  return status !== "notConfigured";
}

/** Whether Codex has no Windows sandbox, counting MXC when a task would request it. */
async function sandboxMissing(cwd: string, launch: LaunchSettings) {
  const { ready, mxc } = await withTaskServer(cwd, launch, async (client) => {
    if (await configured(client)) return { ready: true, mxc: false };

    const [{ config }, managed, features] = await Promise.all([
      client
        .request("config/read", { cwd })
        .then((value) => z.object({ config: integrationConfig }).parse(value)),
      readRequirements(client),
      listEntries(client, "experimentalFeature/list", featureEntry),
    ]);

    return {
      ready: false,
      mxc: preferMxc(features, managed?.featureRequirements, config),
    };
  });

  if (ready || !mxc) return !ready;

  // Codex reports readiness for the features its server started with.
  const args = [...launch.args, "-c", "features.prefer_mxc=true"];

  return !(await withTaskServer(cwd, { ...launch, args }, configured));
}

/**
 * Checks whether Codex can sandbox commands on Windows. Each result lasts five
 * minutes, as completing Codex's sandbox setup changes it.
 */
export class CodexSandboxCheck {
  private missing = new CachedRead<boolean>({
    failureEvent: "provider.sandbox_check_failed",
  });

  constructor(
    private folder: string,
    private discovery: Pick<CodexDiscovery, "localLaunch">,
  ) {}

  /**
   * The provider's metadata, with a warning only when Codex reports that no
   * sandbox is configured. An unknown result adds none.
   */
  async metadata(refresh: boolean): Promise<ProviderMetadata> {
    if (process.platform !== "win32") return codexMetadata;

    const missing = await this.missing
      .get(
        async () =>
          within(
            sandboxMissing(this.folder, await this.discovery.localLaunch()),
            "The Codex sandbox check timed out.",
            12_000,
          ),
        { refresh },
      )
      .catch(() => false);

    return missing ? codexMetadataWithoutSandbox : codexMetadata;
  }
}
