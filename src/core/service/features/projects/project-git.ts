import { isDeepStrictEqual } from "node:util";

import type { GitState } from "../../../shared/tasks/model.ts";
import {
  worktreesChangedAt,
  type LinkedCheckout,
} from "../workspaces/checkout.ts";

export type CheckoutState = LinkedCheckout & {
  git?: GitState;
  missing?: true;
};

export type ProjectTarget = CheckoutState & {
  repository: string;
  name: string;
  kind: string;
  inherited?: true;
};

export type GitReadMode = "panel" | "list";

type Display = { state: CheckoutState; worktrees: ProjectTarget[] };

type Entry = {
  revision: string | null;
  value?: Display;
  changedAt?: number;
  expires?: number;
  failed?: boolean;
  pending?: Promise<void>;
};

const GIT_STATE_REUSE_MS = 10_000;

/** Git display reads belong to a registration, including worktrees it supplies. */
export class ProjectGit {
  private entries = new Map<string, Entry>();

  constructor(
    private read: (repository: string, linked: boolean) => Promise<Display>,
    private changed: () => void,
  ) {}

  reconcile(roots: { path: string; kind: string; revision: string | null }[]) {
    const registered = new Set<string>();

    for (const { path, kind, revision } of roots) {
      if (kind !== "repository") continue;
      registered.add(path);

      if (this.entries.get(path)?.revision !== revision) {
        this.entries.set(path, { revision });
      }
    }

    for (const path of this.entries.keys()) {
      if (!registered.has(path)) this.entries.delete(path);
    }
  }

  current(repository: string, mode: GitReadMode) {
    const entry = this.entries.get(repository);

    return mode === "list" && entry?.failed ? undefined : entry?.value;
  }

  /** A warm panel view need not wait even for the directory stat. */
  async prepare(repository: string, mode: GitReadMode) {
    const entry = this.entries.get(repository);
    if (!entry) return;

    entry.pending ??= this.refresh(repository, entry).finally(() => {
      entry.pending = undefined;
    });

    if (mode === "list" || !entry.value) await entry.pending;
  }

  private async refresh(repository: string, entry: Entry) {
    const changedAt = await worktreesChangedAt(repository);
    if (this.entries.get(repository) !== entry) return;

    if (
      entry.changedAt === changedAt &&
      entry.expires &&
      Date.now() < entry.expires
    ) {
      return;
    }

    const previous = entry.value;

    const value = await this.read(repository, changedAt !== undefined).catch(
      () => undefined,
    );

    const latest = await worktreesChangedAt(repository);
    if (this.entries.get(repository) !== entry) return;

    // Never revive links from an obsolete listing, even if Git failed.
    const moved = latest !== changedAt;

    if (value && !moved) {
      entry.value = value;
    } else if (previous && latest !== entry.changedAt) {
      entry.value = { state: previous.state, worktrees: [] };
    }

    entry.failed = !value || moved;
    entry.changedAt = latest;
    entry.expires = moved ? undefined : Date.now() + GIT_STATE_REUSE_MS;
    if (previous && !isDeepStrictEqual(previous, entry.value)) this.changed();
  }
}
