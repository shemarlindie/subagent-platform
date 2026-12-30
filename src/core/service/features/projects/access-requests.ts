import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";

import type {
  ApprovalDecider,
  InputAuthority,
} from "../../../shared/tasks/model.ts";
import { LruCache } from "../../platform/lru-cache.ts";
import { ProjectTargetError } from "../workspaces/workspace.ts";
import { checkoutIdentity } from "./approvals.ts";
import type { Projects } from "./projects.ts";

interface Destination {
  owner: string;
  host: string;
  path: string;
  target: string;
  repository: string;
  fallback: string;
  decider: () => ApprovalDecider;
}

interface AccessRequest extends Destination {
  identity: string;
  expires: number;
  answering?: boolean;
}

const effects = (repository: string) =>
  `Allow tasks in ${JSON.stringify(repository)}? This grants lasting access. Adding a main Git checkout also covers its linked worktrees. Worker settings are reviewed separately.`;

/** A blocked start has no task. Keep only the reviewed destination until the decision. */
export class AccessRequests {
  private pending = new LruCache<string, AccessRequest>(64);

  constructor(private projects: Projects) {}

  /** A superseded prompt must not restore a grant the user later revokes. */
  registered(repository: string) {
    this.pending.deleteWhere((entry) => entry.repository === repository);
  }

  open(destination: Destination) {
    const { repository, fallback } = destination;
    const request_id = randomUUID();
    const decision_maker = destination.decider();

    this.pending.set(request_id, {
      ...destination,
      identity: checkoutIdentity(repository),
      expires: Date.now() + 15 * 60_000,
    });

    return {
      waiting_reason: "Waiting for project access approval",
      pending_response: {
        type: "project_access",
        request_id,
        repository,
        decision_maker,
        effects: effects(repository),
        next_step:
          decision_maker === "parent_agent"
            ? "No task started. With prior user consent for this folder, call respond with approved=true. Otherwise ask first. Use approved=false to cancel."
            : "No task started. Call respond with approved=true to ask the user. If the host can't confirm, use the panel. " +
              fallback,
      },
    };
  }

  async answer(
    owner: string,
    host: string,
    authority: InputAuthority,
    { request_id, approved }: { request_id: string; approved: boolean },
  ) {
    const entry = this.pending.get(request_id);

    if (
      !entry ||
      entry.answering ||
      entry.owner !== owner ||
      entry.host !== host ||
      entry.expires <= Date.now()
    ) {
      throw new ProjectTargetError(
        "Project access request is stale. Start again to review the folder.",
      );
    }

    const { path, target, repository, identity, fallback } = entry;

    const needsUser = () =>
      authority === "parent" && entry.decider() !== "parent_agent";

    if (approved && needsUser()) {
      return {
        confirmation_required: {
          message: effects(repository),
          answer: { type: "project_access", request_id, approved },
        },
        next_step: "If the user wants to proceed, use the panel. " + fallback,
      };
    }

    // Registration can yield during filesystem and Git probes. Check again at the write.
    const authorize = () => {
      if (
        this.pending.get(request_id) !== entry ||
        entry.expires <= Date.now() ||
        needsUser()
      ) {
        throw new ProjectTargetError(
          "Project access approval changed. Start again to review it.",
        );
      }

      if (
        checkoutIdentity(repository) !== identity ||
        (path !== repository && realpathSync.native(path) !== target)
      ) {
        throw new ProjectTargetError(
          "The project folder changed. Start again to review it.",
        );
      }
    };

    entry.answering = true;

    try {
      if (!approved) return { cancelled: true };

      await this.projects.registerExact(repository, authorize);

      return {
        repository,
        next_step: "Retry the same start_task once. No task has started yet.",
      };
    } finally {
      this.pending.delete(request_id);
    }
  }
}
