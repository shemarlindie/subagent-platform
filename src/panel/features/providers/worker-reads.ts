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
   * Whether to read again. Unready workers, in the panel's project or a form's,
   * are checked on each refresh so a fix appears promptly.
   */
  stale() {
    const { repository, workers, projectWorkers } = this.context.snapshot();

    return (
      !workers.length ||
      repository !== this.repository ||
      [workers, ...Object.values(projectWorkers)]
        .flat()
        .some((worker) => worker.readiness?.ready === false) ||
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
    this.readAt = Date.now();
    this.repository = repository;

    return workers;
  }

  /** Reads and shows the workers, unless the panel moved to another project. */
  async refresh(read = () => this.read()) {
    const { repository } = this.context.snapshot();
    const workers = await read();
    const { context } = this;

    if (!context.closed() && repository === context.snapshot().repository) {
      context.patch({ workers, workersLoaded: true });
    }
  }

  /** Checks the workers again now, such as after signing in. */
  recheck() {
    const { repository } = this.context.snapshot();

    return this.refresh(() => this.list("refresh", repository));
  }

  private list(catalog: "omit" | "refresh", repository?: string) {
    return this.context.tool<Worker[]>("list_workers", {
      catalog,
      ...(repository && { repository }),
    });
  }
}
