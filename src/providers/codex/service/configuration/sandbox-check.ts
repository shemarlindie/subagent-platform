import { z } from "zod";

import { CachedRead } from "../../../../core/service/features/providers/cached-read.ts";
import { within } from "../../../../core/service/platform/timeout.ts";
import type { ProviderMetadata } from "../../../../core/shared/providers/metadata.ts";
import {
  codexMetadata,
  codexMetadataWithoutSandbox,
  sandboxModes,
  type SandboxMode,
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

/**
 * The setup modes policy allows when Codex has no Windows sandbox, or undefined
 * when it has one. MXC counts when a task would request it.
 */
async function missingSandbox(
  cwd: string,
  launch: LaunchSettings,
): Promise<SandboxMode[] | undefined> {
  const missing = await withTaskServer(cwd, launch, async (client) => {
    if (await configured(client)) return undefined;

    const [{ config }, managed, features] = await Promise.all([
      client
        .request("config/read", { cwd })
        .then((value) => z.object({ config: integrationConfig }).parse(value)),
      readRequirements(client),
      listEntries(client, "experimentalFeature/list", featureEntry),
    ]);

    const allowed = managed?.allowedWindowsSandboxImplementations;

    return {
      modes: sandboxModes.filter((mode) => allowed?.includes(mode) ?? true),
      mxc: preferMxc(features, managed?.featureRequirements, config),
    };
  });

  if (!missing?.mxc) return missing?.modes;

  // Codex reports readiness for the features its server started with.
  const args = [...launch.args, "-c", "features.prefer_mxc=true"];

  return (await withTaskServer(cwd, { ...launch, args }, configured))
    ? undefined
    : missing.modes;
}

/**
 * Checks whether Codex can sandbox commands on Windows. Each result lasts five
 * minutes, as completing Codex's sandbox setup changes it.
 */
export class CodexSandboxCheck {
  private missing = new CachedRead<SandboxMode[] | undefined>({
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
            missingSandbox(this.folder, await this.discovery.localLaunch()),
            "The Codex sandbox check timed out.",
            12_000,
          ),
        { refresh },
      )
      .catch(() => undefined);

    return missing ? codexMetadataWithoutSandbox(missing) : codexMetadata;
  }
}
