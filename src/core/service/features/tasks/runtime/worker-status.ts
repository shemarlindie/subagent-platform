import type { WorkerStatus } from "../../../../shared/providers/types.ts";
import type { SharedSettings } from "../../../../shared/settings/settings-schema.ts";
import { roles } from "../../../../shared/tasks/model.ts";
import type { Provider } from "../../providers/types.ts";

export type CatalogRead = "read" | "omit" | "refresh";

export const worker = (p: Provider) => ({
  provider: p.id,
  capabilities: p.capabilities,
  metadata: p.metadata,
  profiles: [...roles],
});

/**
 * A worker with what its provider reports now: readiness, and the models and
 * policy in `repository`, an approved project folder, or outside any project.
 */
export async function workerStatus(
  provider: Provider,
  settings: SharedSettings,
  repository?: string,
  catalog: CatalogRead = "read",
): Promise<ReturnType<typeof worker> & WorkerStatus> {
  const readiness = await provider.readiness?.(
    { retryFailed: catalog === "refresh" },
    repository,
    settings,
  );

  const ready = readiness?.ready !== false;
  const refresh = catalog === "refresh";
  const metadata = ready ? provider.updateMetadata?.(refresh) : undefined;

  // Built after the update, which can replace the provider metadata.
  const known = () => ({
    ...worker(provider),
    ...(readiness && { readiness }),
  });

  // Model discovery launches the runtime, so it waits until that is ready.
  if (catalog === "omit" || !provider.models || !ready) {
    await metadata;

    return known();
  }

  const [models] = await Promise.all([
    provider.models(settings, repository, refresh).catch(() => undefined),
    metadata,
  ]);

  const policy = await provider
    .policy?.(settings, repository)
    .catch(() => undefined);

  return {
    ...known(),
    ...(models
      ? { models }
      : {
          model_discovery_error:
            "Model discovery unavailable; enter a model ID or retry later.",
        }),
    ...(policy && { policy }),
  };
}
