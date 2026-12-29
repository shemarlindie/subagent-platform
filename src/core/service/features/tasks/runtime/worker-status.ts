import type { WorkerStatus } from "../../../../shared/providers/types.ts";
import type { SharedSettings } from "../../../../shared/settings/settings-schema.ts";
import { roles } from "../../../../shared/tasks/model.ts";
import { approvedFolder } from "../../projects/projects.ts";
import type { Provider } from "../../providers/types.ts";
import type { Control } from "./control.ts";
import { inspectProject } from "./project-check.ts";

export type CatalogRead = "read" | "omit" | "refresh" | "display";

export const worker = (p: Provider) => ({
  provider: p.id,
  capabilities: p.capabilities,
  metadata: p.metadata,
  profiles: [...roles],
});

/**
 * Read readiness and suggestions under the same credential and settings boundary.
 */
async function workerStatus(
  provider: Provider,
  settings: SharedSettings,
  {
    current,
    repository,
    catalog,
  }: {
    current: () => boolean;
    repository?: string;
    catalog?: CatalogRead;
  },
): Promise<WorkerStatus> {
  const refresh = catalog === "refresh";

  const readiness = await provider.readiness?.(
    { refresh },
    repository,
    settings,
  );

  if (!current()) return {};
  const ready = readiness?.ready !== false;
  const metadata = ready ? provider.updateMetadata?.(refresh) : undefined;

  const known = readiness ? { readiness } : {};

  // Model discovery launches the runtime, so it waits until that is ready.
  if (catalog === "omit" || !provider.models || !ready) {
    await metadata;

    return known;
  }

  const directory = provider.projectSettings?.independentModels?.(settings)
    ? undefined
    : repository;

  const lookup = provider.modelCatalog
    ? provider.modelCatalog(settings, directory, refresh)
    : provider
        .models(settings, directory, refresh)
        .then((models) => ({ models, partial: false }));

  const [result] = await Promise.all([lookup.catch(() => undefined), metadata]);
  if (!current()) return {};

  return {
    ...known,
    ...(result
      ? {
          models: result.models,
          ...(result.partial && { models_partial: true }),
        }
      : { model_discovery_error: "Model discovery unavailable. Retry later." }),
  };
}

/** A display cache hit must not extend the lifetime of a provider's policy. */
async function currentPolicy(
  provider: Provider,
  settings: SharedSettings,
  checkout: string | undefined,
  status: WorkerStatus,
) {
  if (!status.models && !status.model_discovery_error) return;
  if (status.models_partial && !status.readiness) return;

  return provider.policy?.(settings, checkout).catch(() => undefined);
}

/** Re-registration and replacing a checkout retire its previous results. */
function checkoutScope({
  state,
  identity,
  grant,
  approval,
}: Awaited<ReturnType<typeof inspectProject>>) {
  return {
    source: state.source,
    identity: JSON.stringify([identity, grant, state.home, approval?.id]),
  };
}

type ListedWorker = ReturnType<typeof worker> & WorkerStatus;

/** Check approval before choosing the directory, credentials and settings for discovery. */
export async function readWorkers(
  c: Control,
  owner: string,
  repository?: string,
  catalog: CatalogRead = "read",
): Promise<ListedWorker[]> {
  const revision = c.folderTrustRevision;
  const current = () => c.folderTrustRevision === revision;
  const folder = await approvedFolder(c, repository);
  const settings = c.settings.shared(owner);

  async function read(provider: Provider): Promise<ListedWorker> {
    const gate = provider.projectSettings;

    const project =
      gate && folder
        ? await inspectProject(c, provider, owner, folder).catch(
            () => undefined,
          )
        : undefined;

    const pending = gate && (!project || project.state.review);

    const checkout = pending ? undefined : folder;

    const installation = await gate?.installation?.(catalog === "refresh");
    if (!current()) return worker(provider);

    const installed = JSON.stringify(installation?.details);
    c.catalogs.installation(provider.id, installed);
    const base = { ...worker(provider), readiness: installation };
    if (catalog === "omit" && pending) return base;

    const load = (active: () => boolean) =>
      workerStatus(provider, settings, {
        current: () => {
          if (!active()) return false;
          if (!project || pending) return true;

          try {
            project.check();

            return true;
          } catch {
            return false;
          }
        },
        repository: checkout,
        catalog,
      });

    const status =
      catalog === "omit"
        ? await load(current)
        : await c.catalogs.read(
            {
              owner,
              provider: provider.id,
              repository: checkout,
              ...(checkout && project && checkoutScope(project)),
              installation: installed,
            },
            catalog,
            async (active) =>
              installation?.ready === false
                ? { readiness: installation }
                : load(active),
          );

    const policy = current()
      ? await currentPolicy(provider, settings, checkout, status)
      : undefined;

    // A project can supply credentials. Only installation can block its review.
    const listed = pending
      ? { ...status, ...base }
      : { ...worker(provider), ...status };

    return policy ? { ...listed, policy } : listed;
  }

  const workers = await Promise.all([...c.providers.values()].map(read));

  return current() ? workers : c.workers();
}
