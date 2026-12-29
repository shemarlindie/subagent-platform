import { isDeepStrictEqual } from "node:util";

import type { WorkerStatus } from "../../../../shared/providers/types.ts";

export type CatalogRead = "read" | "refresh" | "display";
const CATALOG_TTL = 5 * 60_000;

type PolicyRead = () => Promise<WorkerStatus["policy"]>;

function needsPolicy({
  readiness,
  models,
  model_discovery_error,
}: WorkerStatus) {
  return readiness?.ready !== false && !!(models || model_discovery_error);
}

type Invalidation = { provider: string; repository?: string; owner?: string };

type Scope = {
  provider: string;
  repository?: string;
  owner: string;
  source?: string;
  identity?: string;
  installation?: string;
};

const catalogKey = (owner: string, provider: string, repository?: string) =>
  JSON.stringify([owner, provider, repository]);

type Load = (current: () => boolean) => Promise<WorkerStatus>;

type Entry = {
  scope: Scope;
  status?: WorkerStatus;
  pending?: Promise<WorkerStatus>;
  notify?: boolean;
  expires: number;
  /** The last complete list can outlive its routing eligibility. */
  validUntil: number;
  listed: Set<string>;
};

/** Display reads may reuse an expired list. Only fresh global catalogs can route a task. */
export class WorkerCatalogs {
  private entries = new Map<string, Entry>();
  revision = 0;

  constructor(private changed: (owner: string) => void) {}

  get(owner: string) {
    const catalogs = [];

    for (const { scope, status, validUntil } of this.entries.values()) {
      if (
        scope.owner === owner &&
        !scope.repository &&
        validUntil > Date.now() &&
        status?.models
      ) {
        catalogs.push({ provider: scope.provider, models: status.models });
      }
    }

    return catalogs;
  }

  /** Local approvals affect one owner. Native trust can also cover linked checkouts. */
  invalidate({ provider, repository, owner }: Invalidation) {
    for (const [key, { scope }] of this.entries) {
      if (scope.provider !== provider || (owner && scope.owner !== owner)) {
        continue;
      }

      if (
        repository &&
        scope.repository !== repository &&
        scope.source !== repository
      ) {
        continue;
      }

      this.entries.delete(key);
    }
  }

  /** An installation change affects every owner and checkout for this worker. */
  installation(provider: string, installation?: string) {
    for (const [key, { scope }] of this.entries) {
      if (scope.provider === provider && scope.installation !== installation) {
        this.entries.delete(key);
      }
    }
  }

  private entry(key: string, scope: Scope) {
    let entry = this.entries.get(key);

    if (
      !entry ||
      entry.scope.identity !== scope.identity ||
      entry.scope.source !== scope.source
    ) {
      const global =
        scope.repository &&
        this.entries.get(catalogKey(scope.owner, scope.provider));

      entry = {
        scope,
        expires: 0,
        validUntil: 0,
        listed: new Set(global ? global.listed : []),
      };
    }

    this.entries.delete(key);
    this.entries.set(key, entry);

    if (this.entries.size > 64) {
      const oldest = this.entries.keys().next().value;
      if (oldest) this.entries.delete(oldest);
    }

    return entry;
  }

  async read(
    scope: Scope,
    mode: CatalogRead,
    load: Load,
    readPolicy?: PolicyRead,
  ) {
    const key = catalogKey(scope.owner, scope.provider, scope.repository);
    const entry = this.entry(key, scope);
    const { status } = entry;

    const policy =
      readPolicy && (() => readPolicy().catch(() => entry.status?.policy));

    if (mode !== "refresh" && status && Date.now() < entry.expires) {
      // Provider policy can expire sooner than the model list. A panel
      // receives changes through its revision without waiting on another worker.
      if (!policy || !needsPolicy(status)) return status;
      const refresh = this.readPolicy(key, entry, status, policy);

      return mode === "display" ? status : refresh;
    }

    const background = mode !== "refresh" && (!!status || mode === "display");
    entry.notify ||= background;
    entry.pending ??= this.refresh(key, entry, load, policy);
    if (!background) return entry.pending;

    return {
      ...status,
      ...(status?.models && { models_partial: true }),
      ...(mode === "display" && { models_pending: true }),
    };
  }

  private async readPolicy(
    key: string,
    entry: Entry,
    status: WorkerStatus,
    read: PolicyRead,
  ) {
    const policy = await read();
    if (this.entries.get(key) !== entry) return {};

    if (entry.status === status && !isDeepStrictEqual(policy, status.policy)) {
      entry.status = { ...status, policy };
      this.publish(entry);
    }

    return entry.status ?? {};
  }

  private publish(entry: Entry) {
    this.revision++;
    this.changed(entry.scope.owner);
  }

  private async refresh(
    key: string,
    entry: Entry,
    load: Load,
    policy?: PolicyRead,
  ) {
    const current = () => this.entries.get(key) === entry;
    let result: WorkerStatus;

    try {
      result = await load(current);

      if (policy && current() && needsPolicy(result)) {
        result.policy = await policy();
      }
    } catch {
      result = {
        model_discovery_error: "Could not load model choices.",
        policy: entry.status?.policy,
      };
    }

    if (!current()) return {};
    entry.pending = undefined;
    const previous = entry.status;

    this.retainChoices(entry, result);
    entry.status = result;

    entry.expires =
      Date.now() + (result.readiness?.ready === false ? 30_000 : CATALOG_TTL);

    if (entry.notify || (previous && !isDeepStrictEqual(previous, result))) {
      entry.notify = false;
      this.publish(entry);
    }

    return result;
  }

  private retainChoices(entry: Entry, result: WorkerStatus) {
    const previous = entry.status;

    if (result.readiness?.details.problem === "signed_out") {
      entry.validUntil = 0;
      entry.listed.clear();

      return;
    }

    if (result.readiness?.ready === false) result.policy = previous?.policy;

    if (!result.models || (result.models_partial && entry.validUntil)) {
      result.models = previous?.models;
      result.removed_models = previous?.removed_models;
      if (result.models) result.models_partial = true;

      return;
    }

    const ids = new Set(
      result.models.flatMap((m) =>
        m.resolvedModel ? [m.value, m.resolvedModel] : [m.value],
      ),
    );

    if (!result.models_partial) {
      entry.validUntil = Date.now() + CATALOG_TTL;
      const removed = [...entry.listed].filter((id) => !ids.has(id));
      if (removed.length) result.removed_models = removed;
    }

    for (const id of ids) entry.listed.add(id);
  }
}
