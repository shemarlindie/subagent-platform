import type { Snapshot, Worker } from "../../app/state/types.ts";
import { sharedRequest } from "../../shared/utils/shared-request.ts";

const WORKERS_FRESH_MS = 5 * 60_000;

interface WorkerReadsContext {
  snapshot(): Snapshot;
  patch(patch: Partial<Snapshot>): void;
  closed(): boolean;
  tool<T>(name: string, args?: Record<string, unknown>): Promise<T>;
}

/**
 * Reads which workers can start tasks, for the panel's project when it has one,
 * as the project's settings can hold a worker's key.
 */
export class WorkerReads {
  private readAt = 0;
  private repository?: string;
  private share?: { repository?: string; read: () => Promise<Worker[]> };

  constructor(private context: WorkerReadsContext) {}

  /**
   * Whether to read again. Unready workers are checked on each refresh so a fix
   * appears promptly.
   */
  stale() {
    const { repository, workers } = this.context.snapshot();

    return (
      !workers.length ||
      repository !== this.repository ||
      workers.some((worker) => worker.readiness?.ready === false) ||
      Date.now() - this.readAt >= WORKERS_FRESH_MS
    );
  }

  /** Reads readiness without model catalogs. Concurrent callers share a read. */
  async read() {
    const { repository } = this.context.snapshot();

    if (this.share?.repository !== repository || !this.share) {
      this.share = {
        repository,
        read: sharedRequest(() => this.list("omit", repository)),
      };
    }

    const workers = await this.share.read();

    // Once the panel moves to another project, the next refresh reads again.
    const moved = repository !== this.context.snapshot().repository;
    this.readAt = moved ? 0 : Date.now();
    this.repository = repository;

    return workers;
  }

  /**
   * Reads and shows the workers, unless the panel moved to another project. A
   * recheck, such as after signing in, makes the service check unready ones now.
   */
  async refresh(recheck = false) {
    const { repository } = this.context.snapshot();

    const workers = recheck
      ? await this.list("refresh", repository)
      : await this.read();

    const { context } = this;

    if (!context.closed() && repository === context.snapshot().repository) {
      context.patch({ workers, workersLoaded: true });
    }
  }

  private list(catalog: "omit" | "refresh", repository?: string) {
    return this.context.tool<Worker[]>("list_workers", {
      catalog,
      ...(repository && { repository }),
    });
  }
}
