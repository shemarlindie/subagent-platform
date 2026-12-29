import type { Snapshot, Worker } from "../../app/state/types.ts";

const WORKERS_FRESH_MS = 5 * 60_000;

interface WorkerReadsContext {
  snapshot(): Snapshot;
  patch(patch: Partial<Snapshot>): void;
  closed(): boolean;
  tool<T>(name: string, args?: Record<string, unknown>): Promise<T>;
}

type Read = { repository?: string; loading: boolean; done?: Promise<void> };

/**
 * Keeps which workers can start tasks current, for the panel's project when it
 * has one, as the project's settings can hold a worker's key.
 */
export class WorkerReads {
  private latest?: Read;
  private readAt?: number;

  constructor(private context: WorkerReadsContext) {}

  /** Whether the shown workers were read for this project. */
  shows(repository: string) {
    return !!this.readAt && this.context.snapshot().repository === repository;
  }

  /**
   * Starts over for a new project. What kept a worker from starting tasks, such
   * as a sign-out, can differ there.
   */
  reset() {
    this.readAt = undefined;

    return {
      workers: this.context
        .snapshot()
        .workers.map((worker) =>
          worker.readiness?.ready === false
            ? { ...worker, readiness: undefined }
            : worker,
        ),
    };
  }

  /**
   * Whether to read again. Unready workers are checked on each refresh so a fix
   * appears promptly.
   */
  stale() {
    const { workers } = this.context.snapshot();

    return (
      !this.readAt ||
      workers.some((worker) => worker.readiness?.ready === false) ||
      Date.now() - this.readAt >= WORKERS_FRESH_MS
    );
  }

  /** A draft needs the installed workers even if another project's credential check is pending. */
  async loadForDraft() {
    const workers = await this.context.tool<Worker[]>("list_workers", {
      catalog: "omit",
    });

    if (!this.context.closed() && !this.context.snapshot().workersLoaded) {
      this.context.patch({ workers, workersLoaded: true });
    }
  }

  /**
   * Shows the workers without model catalogs, sharing a read already under way.
   * A recheck, such as after signing in, makes the service check unready ones
   * now. Settles once the panel's current project is shown.
   */
  async refresh(recheck = false): Promise<void> {
    const { repository } = this.context.snapshot();
    const { latest } = this;

    if (latest?.loading && latest.repository === repository && !recheck) {
      return latest.done;
    }

    const read: Read = { repository, loading: true };
    this.latest = read;
    read.done = this.load(read, recheck);

    return read.done;
  }

  private async load(read: Read, recheck: boolean): Promise<void> {
    const { context } = this;
    const { repository } = read;

    const result = await context
      .tool<Worker[]>("list_workers", {
        catalog: recheck ? "refresh" : "omit",
        ...(repository && { repository }),
      })
      .then(
        (workers) => ({ workers }),
        (error: unknown) => ({ error }),
      );

    read.loading = false;
    if (context.closed()) return;

    // A later read took over, or the panel moved to another project.
    if (this.latest !== read) return this.latest?.done;
    if (repository !== context.snapshot().repository) return this.refresh();

    if ("error" in result) throw result.error;

    this.readAt = Date.now();

    context.patch({
      // A recheck also returns the project's catalogs, which forms read themselves.
      workers: result.workers.map(
        ({
          models: _models,
          policy: _policy,
          model_discovery_error: _error,
          models_partial: _partial,
          removed_models: _removed,
          ...worker
        }) => worker,
      ),
      workersLoaded: true,
    });
  }
}
