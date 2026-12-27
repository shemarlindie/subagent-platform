import type { ModelCatalog } from "../../../../shared/providers/model-provider.ts";
import type { WorkerStatus } from "../../../../shared/providers/types.ts";
import type { SharedSettings } from "../../../../shared/settings/settings-schema.ts";
import { roles } from "../../../../shared/tasks/model.ts";
import { LruCache } from "../../../platform/lru-cache.ts";
import { approvedFolder } from "../../projects/projects.ts";
import type { Provider } from "../../providers/types.ts";
import type { Control } from "./control.ts";
import { inspectProject } from "./project-check.ts";

/** Only catalogs read outside a project can identify a worker before startup. */
export class WorkerCatalogs {
  private known = new LruCache<
    string,
    Map<string, { expires: number; catalog: ModelCatalog }>
  >(32);

  save(owner: string, { provider, models }: ModelCatalog) {
    const byProvider = this.known.get(owner) ?? new Map();

    byProvider.set(provider, {
      catalog: { provider, models },
      expires: Date.now() + 5 * 60_000,
    });

    this.known.set(owner, byProvider);
  }

  clear() {
    this.known = new LruCache(32);
  }

  get(owner: string) {
    const entries = this.known.get(owner)?.values() ?? [];

    return [...entries].flatMap(({ catalog, expires }) =>
      Date.now() < expires ? [catalog] : [],
    );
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
async function workerStatus(
  provider: Provider,
  settings: SharedSettings,
  {
    current,
    repository,
    catalog,
    independent,
  }: {
    current: () => boolean;
    repository?: string;
    catalog?: CatalogRead;
    independent: boolean;
  },
): Promise<ListedWorker> {
  const refresh = catalog === "refresh";

  const readiness = await provider.readiness?.(
    { refresh },
    repository,
    settings,
  );

  if (!current()) return worker(provider);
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
    provider
      .models(settings, independent ? undefined : repository, refresh)
      .catch(() => undefined),
    metadata,
  ]);

  if (!current()) return worker(provider);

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

type ListedWorker = ReturnType<typeof worker> & WorkerStatus;

/** A checkout cannot supply a catalog to a different project or trigger a fresh read before review. */
export async function readWorkers(
  c: Control,
  owner: string,
  repository?: string,
  catalog?: CatalogRead,
): Promise<ListedWorker[]> {
  const folder = await approvedFolder(c, repository);
  const revision = c.folderTrustRevision;
  const current = () => c.folderTrustRevision === revision;

  const settings = c.settings.shared(owner);

  const workers = await Promise.all(
    [...c.providers.values()].map(async (provider) => {
      const gate = provider.projectSettings;

      const project =
        gate &&
        folder &&
        (await inspectProject(c, provider, owner, folder).catch(
          () => undefined,
        ));

      if (gate && (!project || project.state.review)) {
        const installation = await gate.installation?.(catalog === "refresh");

        const models =
          catalog !== "omit" &&
          c.catalogs.get(owner).find((item) => item.provider === provider.id)
            ?.models;

        return {
          ...worker(provider),
          ...(installation && { readiness: installation }),
          ...(models && { models }),
        };
      }

      if (!current()) return worker(provider);

      const independent = !folder || !!gate?.independentModels?.(settings);

      const status = await workerStatus(provider, settings, {
        current,
        repository: folder,
        catalog,
        independent,
      });

      if (independent && status.models && current()) {
        c.catalogs.save(owner, status);
      }

      return status;
    }),
  );

  // Another worker may still have been loading when this one's approval changed.
  if (!current()) return c.workers();

  return workers;
}
