import { maxPathLength } from "../../../../../core/shared/filesystem/path-limit.ts";
import { errorMessage } from "../../../../../panel/shared/utils/error-message.ts";
import type { LocalState } from "../../runtime/local-state.ts";
import type { Panel } from "../../runtime/panel.ts";

const REVIEW = "project-review";

export type ProjectReview = {
  repository: string;
  saving?: boolean;
  error?: string;
};

export const projectReview = (local: LocalState) =>
  local.get<ProjectReview>(REVIEW);

/** Reopen a pending review without letting another request replace its path. */
export async function requestProjectReview(
  { local, host }: Panel,
  path: unknown,
) {
  if (
    typeof path !== "string" ||
    path.length > maxPathLength ||
    !/^(?:\/|[a-z]:[\\/]|\\\\)/i.test(path) ||
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(path) ||
    path.trim() !== path
  ) {
    return { deny: "Use the exact, printable absolute path from start_task." };
  }

  const pending = projectReview(local);
  if (!pending) local.navigate(REVIEW, { repository: path });

  const message = await host.openPane({ focus: false });

  if (pending && pending.repository !== path) {
    return { deny: "Another project is awaiting review in the pane." };
  }

  return {
    result: message + " Wait for the user to approve and ask you to retry.",
  };
}

/** A stale press or save must never dismiss a newer request. */
export function closeProjectReview(local: LocalState, review?: ProjectReview) {
  const current = projectReview(local);
  if (!current || (review && current !== review)) return false;
  local.clear(REVIEW);

  return true;
}

export async function approveProject(
  { controller, host, local }: Panel,
  review: ProjectReview,
) {
  if (projectReview(local) !== review) return;
  const { repository } = review;
  const pending = { repository, saving: true };
  local.set(REVIEW, pending);

  try {
    await controller.projects.approveExact(repository);

    if (closeProjectReview(local, pending)) {
      host.notify("Project approved. Ask Claude to retry.");
    }
  } catch (failure) {
    if (projectReview(local) === pending) {
      local.set(REVIEW, { repository, error: errorMessage(failure) });
    }
  }
}
