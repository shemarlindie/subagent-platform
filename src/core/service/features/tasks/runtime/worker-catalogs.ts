import { isDeepStrictEqual } from "node:util";

import type { WorkerStatus } from "../../../../shared/providers/types.ts";
import type { CatalogRead } from "./worker-status.ts";

type Scope = {
  owner: string;
  provider: string;
  repository?: string;
  source?: string;
  identity?: string;
  installation?: string;
};

type Load = (current: () => boolean) => Promise<WorkerStatus>;

type Entry = {
  scope: Scope;
  status?: WorkerStatus;
  pending?: Promise<WorkerStatus>;
  notify?: boolean;
  expires: number;
  complete?: WorkerStatus["models"];
  validUntil?: number;
  listed: Set<string>;
};

/** Display reads may reuse an expired list. Only fresh global catalogs can route a task. */
export class WorkerCatalogs {
  private entries = new Map<string, Entry>();
  revision = 0;

  constructor(private changed: (owner: string) => void) {}

  get(owner: string) {
    const catalogs = [];

    for (const { scope, validUntil, complete } of this.entries.values()) {
      if (
        scope.owner === owner &&
        !scope.repository &&
        validUntil &&
        validUntil > Date.now() &&
        complete
      ) {
        catalogs.push({ provider: scope.provider, models: complete });
      }
    }

    return catalogs;
  }

  /** Local approvals affect one owner. Native trust can also cover linked checkouts. */
  invalidate({
    provider,
    repository,
    owner,
  }: {
    provider: string;
    repository?: string;
    owner?: string;
  }) {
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
        this.entries.get(
          JSON.stringify([scope.owner, scope.provider, undefined]),
        );

      entry = {
        scope,
        expires: 0,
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
    policy?: () => Promise<WorkerStatus["policy"]>,
  ) {
    const key = JSON.stringify([scope.owner, scope.provider, scope.repository]);
    const entry = this.entry(key, scope);
    const { status } = entry;

    if (mode !== "refresh" && status && Date.now() < entry.expires) {
      // Provider policy can expire sooner than the model list. A panel
      // receives changes through its revision without waiting on another worker.
      if (
        !policy ||
        status.readiness?.ready === false ||
        (!status.models && !status.model_discovery_error)
      ) {
        return status;
      }

      const refresh = this.readPolicy(key, entry, status, policy);

      return mode === "display" ? status : refresh;
    }

    const background = mode !== "refresh" && (!!status || mode === "display");
    entry.notify ||= background;
    entry.pending ??= this.refresh(key, entry, load);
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
    read: () => Promise<WorkerStatus["policy"]>,
  ) {
    const policy = await read().catch(() => status.policy);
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

  private async refresh(key: string, entry: Entry, load: Load) {
    const result: WorkerStatus = await load(
      () => this.entries.get(key) === entry,
    ).catch(() => ({
      model_discovery_error: "Could not load model choices.",
    }));

    if (this.entries.get(key) !== entry) return {};
    entry.pending = undefined;
    const previous = entry.status;

    this.updateModels(entry, result);
    entry.status = result;

    entry.expires =
      Date.now() + (result.readiness?.ready === false ? 30_000 : 5 * 60_000);

    if (entry.notify || (previous && !isDeepStrictEqual(previous, result))) {
      entry.notify = false;
      this.publish(entry);
    }

    return result;
  }

  private updateModels(entry: Entry, result: WorkerStatus) {
    const previous = entry.status;

    if (result.readiness?.details.problem === "signed_out") {
      entry.complete = undefined;
      entry.listed.clear();
    } else if (result.models && !result.models_partial) {
      entry.complete = result.models;
      entry.validUntil = Date.now() + 5 * 60_000;

      const ids = new Set(
        result.models.flatMap((m) =>
          m.resolvedModel ? [m.value, m.resolvedModel] : [m.value],
        ),
      );

      const removed = [...entry.listed].filter((id) => !ids.has(id));
      if (removed.length) result.removed_models = removed;
    } else {
      result.models = entry.complete ?? result.models ?? previous?.models;

      if (result.models) {
        result.models_partial = true;

        if (previous?.removed_models) {
          result.removed_models = previous.removed_models;
        }
      }
    }

    for (const model of result.models ?? []) {
      entry.listed.add(model.value);
      if (model.resolvedModel) entry.listed.add(model.resolvedModel);
    }
  }
}
