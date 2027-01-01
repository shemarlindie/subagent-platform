export type ProjectAccess = {
  grant?: string;
  repository: string;
  inheritedFrom?: string;
  check?: () => void;
};

const stoppedByRemoval =
  "Removing this project stopped the request. Try again once the removal finishes.";

type ProjectStart = { paths: string[]; stopped: boolean };

/**
 * Keeps task starts and project removal apart. A removal stops the starts it
 * overlaps, and a start checks again as it saves, so a removal that began
 * while the start yielded stops it even if the removal already finished.
 */
export class ProjectGuard {
  private removing = new Set<string>();
  private starting = new Set<ProjectStart>();

  /**
   * Runs a start for `repository`. `check` throws once a removal overlapped
   * it or the project lost its approval. Run it in the saving transaction.
   */
  async start<T>(
    { repository, inheritedFrom, check: checkApproval }: ProjectAccess,
    run: (check: () => void) => Promise<T>,
  ) {
    const paths = inheritedFrom ? [repository, inheritedFrom] : [repository];
    this.checkAvailable(paths);
    const start: ProjectStart = { paths, stopped: false };
    this.starting.add(start);

    const check = () => {
      checkApproval?.();

      if (start.stopped) {
        throw new Error(stoppedByRemoval);
      }
    };

    try {
      check();

      return await run(check);
    } finally {
      this.starting.delete(start);
    }
  }

  checkAvailable(paths: string[]) {
    if (paths.some((path) => this.removing.has(path))) {
      throw new Error(stoppedByRemoval);
    }
  }

  /** Stops the project's starts in progress from saving their tasks. */
  stopStarts(repository: string) {
    for (const start of this.starting) {
      if (start.paths.includes(repository)) start.stopped = true;
    }
  }

  /** Holds the project against new starts until `endRemoval`. */
  beginRemoval(repository: string) {
    this.removing.add(repository);
    this.stopStarts(repository);
  }

  endRemoval(repository: string) {
    this.removing.delete(repository);
  }
}
