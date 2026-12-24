import { useEffect } from "react";

import {
  useController,
  useSnapshot,
} from "../../app/state/controller-context.tsx";
import type { Worker } from "../../app/state/types.ts";

/** Stable, so a pending read doesn't render memoized fields again. */
const NO_WORKERS: Worker[] = [];

/** Model choices and policy for a form's approved folder or the global scope. */
export function useProjectWorkers(
  repository: string | undefined,
  fallback: Worker[],
) {
  const controller = useController();

  // The empty scope is the catalog outside any project.
  const scope = repository ?? "";
  const loaded = useSnapshot((state) => state.projectWorkers[scope]);

  // A change to any of these calls for a reread and drops pending reads.
  const { projects, workers, folderTrustRevision } = useSnapshot([
    "projects",
    "workers",
    "folderTrustRevision",
  ]);

  useEffect(() => {
    void controller.projectWorkerReads.load(scope);
  }, [controller, scope, projects, workers, folderTrustRevision]);

  return {
    workers: loaded ?? (repository ? NO_WORKERS : fallback),
    /** Readiness in the folder, which can hold a worker's key. */
    status: loaded ?? fallback,
    pending: !loaded,
  };
}
