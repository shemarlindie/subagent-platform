import type { ModelCatalog } from "../../../../shared/providers/model-provider.ts";
import type { WorkerStatus } from "../../../../shared/providers/types.ts";
import type { SharedSettings } from "../../../../shared/settings/settings-schema.ts";
import { roles } from "../../../../shared/tasks/model.ts";
import { LruCache } from "../../../platform/lru-cache.ts";
import type { Provider } from "../../providers/types.ts";

/** Only catalogs read outside a project can identify a worker before startup. */
export class WorkerCatalogs {
  private known = new LruCache<
    string,
    { expires: number; catalogs: ModelCatalog[] }
  >(32);

  save(owner: string, workers: ModelCatalog[]) {
    const catalogs = workers.map(({ provider, models }) => ({
      provider,
      models,
    }));

    this.known.set(owner, { catalogs, expires: Date.now() + 5 * 60_000 });
  }

  clear() {
    this.known = new LruCache(32);
  }

  get(owner: string) {
    const entry = this.known.get(owner);

    return entry && Date.now() < entry.expires ? entry.catalogs : [];
  }
}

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
  const refresh = catalog === "refresh";

  const readiness = await provider.readiness?.(
    { refresh },
    repository,
    settings,
  );

  const ready = readiness?.ready !== false;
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
