import { maxPathLength } from "../filesystem/path-limit.ts";

/** A blocked panel start can offer access without creating a task. */
export interface ProjectAccessRequest {
  review_project: string;
  message: string;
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
