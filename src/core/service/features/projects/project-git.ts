import { basename } from "node:path";
import { isDeepStrictEqual } from "node:util";

import type { GitState } from "../../../shared/tasks/model.ts";
import {
  listedWorktrees,
  missingCheckout,
  readLinkedCheckout,
  worktreesChangedAt,
  type LinkedCheckout,
} from "../workspaces/checkout.ts";
import { gitState } from "../workspaces/git.ts";

type CheckoutState = LinkedCheckout & {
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
  result?: "ready" | "failed";
  pending?: Promise<void>;
};

const GIT_STATE_REUSE_MS = 10_000;

async function checkoutState(repository: string): Promise<CheckoutState> {
  if (await missingCheckout(repository)) return { missing: true };
  const git = await gitState(repository);

  return git === "none"
    ? { git }
    : { git, ...(await readLinkedCheckout(repository)) };
}

/** Git display reads belong to a registration, including worktrees it supplies. */
export class ProjectGit {
  private entries = new Map<string, Entry>();

  constructor(
    private allowed: (main: string, path: string) => Promise<boolean>,
    private changed: () => void,
  ) {}

  reconcile(roots: { path: string; kind: string; revision: string | null }[]) {
    const entries = new Map<string, Entry>();

    for (const { path, kind, revision } of roots) {
      if (kind !== "repository") continue;
      const entry = this.entries.get(path);
      entries.set(path, entry?.revision === revision ? entry : { revision });
    }

    this.entries = entries;
  }

  current(repository: string, mode: GitReadMode) {
    const entry = this.entries.get(repository);

    return mode === "list" && entry?.result === "failed"
      ? undefined
      : entry?.value;
  }

  /** A warm panel view need not wait even for the directory stat. */
  async prepare(mode: GitReadMode) {
    const waiting = [];

    for (const [repository, entry] of this.entries) {
      entry.pending ??= this.refresh(repository, entry).finally(() => {
        entry.pending = undefined;
      });

      if (mode === "list" || !entry.result) waiting.push(entry.pending);
    }

    await Promise.all(waiting);
  }

  private async read(repository: string, linked: boolean): Promise<Display> {
    const state = await checkoutState(repository);
    const worktrees: ProjectTarget[] = [];

    if (linked && state.git && state.git !== "none" && !state.project) {
      const links = await listedWorktrees(repository);

      for (const { path, branch, hasCommit } of links) {
        if (!(await this.allowed(repository, path))) continue;

        worktrees.push({
          repository: path,
          project: repository,
          ...(branch && { checkout_branch: branch }),
          name: basename(path),
          kind: "repository",
          inherited: true,
          git: hasCommit ? "ready" : "no_commits",
        });
      }
    }

    return { state, worktrees };
  }

  /** A failed listing can keep earlier links only while they still point back. */
  private async retained(repository: string, previous?: Display) {
    if (!previous?.worktrees.length) return previous;
    const worktrees: ProjectTarget[] = [];

    for (const row of previous.worktrees) {
      if (await this.allowed(repository, row.repository)) worktrees.push(row);
    }

    return { state: previous.state, worktrees };
  }

  private async refresh(
    repository: string,
    entry: Entry,
    retry = true,
  ): Promise<void> {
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

    // A concurrent worktree start can change the listing. Read it once more
    // before the panel treats a missing checkout as a removed project.
    const moved = latest !== changedAt;
    if (value && moved && retry) return this.refresh(repository, entry, false);

    const fresh = moved ? undefined : value;
    const next = fresh ?? (await this.retained(repository, previous));
    if (this.entries.get(repository) !== entry) return;

    entry.value = next;
    const cold = !entry.result;
    entry.result = fresh ? "ready" : "failed";
    entry.changedAt = latest;
    entry.expires = moved ? undefined : Date.now() + GIT_STATE_REUSE_MS;
    if (!cold && !isDeepStrictEqual(previous, entry.value)) this.changed();
  }
}
