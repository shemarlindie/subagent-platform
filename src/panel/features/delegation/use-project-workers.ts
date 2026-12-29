import { useEffect } from "react";

import {
  useController,
  useSnapshot,
} from "../../app/state/controller-context.tsx";
import type { Worker } from "../../app/state/types.ts";
import { useDocumentVisible } from "../../shared/utils/use-document-visible.ts";

/** Stable, so a pending read doesn't render memoized fields again. */
const NO_WORKERS: Worker[] = [];

/** How soon a fix, such as signing in, shows in a form that needs one. */
const UNREADY_REREAD_MS = 10_000;

/** Model choices and policy for a form's approved folder or the global scope. */
export function useProjectWorkers(repository: string | undefined) {
  const controller = useController();
  const visible = useDocumentVisible();

  // The empty scope is the catalog outside any project.
  const scope = repository ?? "";
  const loaded = useSnapshot((state) => state.projectWorkers[scope]);

  // A change to any of these calls for a reread and drops pending reads.
  const { projects, workers, folderTrustRevision, catalogRevision } =
    useSnapshot([
      "projects",
      "workers",
      "folderTrustRevision",
      "catalogRevision",
    ]);

  useEffect(() => {
    void controller.projectWorkerReads.load(scope);
  }, [
    controller,
    scope,
    projects,
    workers,
    folderTrustRevision,
    catalogRevision,
  ]);

  const unready = !!loaded?.some((worker) => worker.readiness?.ready === false);

  useEffect(() => {
    if (!unready || !visible) return;

    const timer = setInterval(
      () => void controller.projectWorkerReads.load(scope),
      UNREADY_REREAD_MS,
    );

    return () => clearInterval(timer);
  }, [controller, scope, unready, visible]);

  return {
    access: folderTrustRevision,
    workers: loaded ?? (repository ? NO_WORKERS : workers),
    pending: !loaded,
  };
}
