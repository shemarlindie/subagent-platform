import type { Snapshot, Worker } from "../../app/state/types.ts";
import { reuseUnchanged } from "../../shared/utils/reuse-unchanged.ts";

interface ProjectWorkerReadsContext {
  snapshot(): Snapshot;
  patch(patch: Partial<Snapshot>): void;
  tool<T>(name: string, args?: Record<string, unknown>): Promise<T>;
  /** Whether the global workers were read for this project. */
  showsWorkersOf(repository: string): boolean;
}

/**
 * The state a folder's read follows. Approving or removing a project or
 * changing folder trust changes what the read finds, and new global workers,
 * such as Claude becoming ready, call for a reread. Earlier results stay until
 * it lands, so forms stay usable.
 */
type ReadBasis = Pick<
  Snapshot,
  "projects" | "workers" | "folderTrustRevision" | "catalogRevision"
>;

const current = (basis: ReadBasis, state: Snapshot) =>
  basis.projects === state.projects &&
  basis.workers === state.workers &&
  basis.folderTrustRevision === state.folderTrustRevision &&
  basis.catalogRevision === state.catalogRevision;

/**
 * Reads workers as tasks in a project folder would find them, when a new-task
 * form opens on the folder, and again when the project list, global workers or
 * folder trust change.
 */
export class ProjectWorkerReads {
  private pending = new Map<string, ReadBasis & { refresh: boolean }>();

  constructor(private context: ProjectWorkerReadsContext) {}

  /**
   * Reads a folder's workers, unless a current read is pending. A failed read
   * keeps the folder's previous choices. On a first failure, the global workers
   * stand in and offer a catalog retry. Their readiness counts only when
   * they were read for this folder, as it can differ elsewhere.
   */
  async load(repository: string, refresh = false) {
    const { pending, context } = this;
    const state = context.snapshot();
    const reading = pending.get(repository);

    if (reading && current(reading, state) && (!refresh || reading.refresh)) {
      return;
    }

    const { projects, workers: global, folderTrustRevision } = state;

    const basis = {
      projects,
      workers: global,
      folderTrustRevision,
      catalogRevision: state.catalogRevision,
      refresh,
    };

    pending.set(repository, basis);

    const workers = await context
      .tool<Worker[]>("list_workers", {
        ...(repository && { repository }),
        catalog: refresh ? "refresh" : "display",
      })
      .catch(() => undefined);

    if (pending.get(repository) !== basis) return;
    pending.delete(repository);
    const now = context.snapshot();
    if (!current(basis, now)) return;
    const previous = now.projectWorkers[repository];

    const result =
      workers ??
      previous ??
      now.workers.map((worker) => ({
        ...worker,
        readiness: context.showsWorkersOf(repository)
          ? worker.readiness
          : undefined,
        model_discovery_error: "Could not load model choices.",
      }));

    context.patch({
      projectWorkers: {
        ...now.projectWorkers,
        [repository]: reuseUnchanged(previous ?? now.workers, result),
      },
    });
  }
}
