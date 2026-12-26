import { maxPathLength } from "../filesystem/path-limit.ts";

/** A task destination the caller must change or get approved. */
export class ProjectTargetError extends Error {
  override name = "ProjectTargetError";
}

/** Carries a blocked task destination from the service to the original task form. */
export class ProjectReviewError extends ProjectTargetError {
  constructor(
    readonly repository: string,
    message: string,
  ) {
    super(message);
  }
}

/** Only offer one-click approval for an unambiguous, printable absolute path. */
export function reviewableProject(path: unknown): path is string {
  return (
    typeof path === "string" &&
    path.length <= maxPathLength &&
    /^(?:\/|[a-z]:[\\/]|\\\\)/i.test(path) &&
    !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(path) &&
    path.trim() === path
  );
}
