import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute } from "node:path";

import { and, eq, inArray } from "drizzle-orm";

import { type Database } from "../../platform/database/database.ts";
import { dataDirectory } from "../../platform/service/environment.ts";
import { windowsFolderProblem } from "../../platform/wsl/windows-folders.ts";
import {
  listedWorktrees,
  missingCheckout,
  readLinkedCheckout,
  worktreeMain,
} from "../workspaces/checkout.ts";
import { gitState, gitWorkTreeRoot } from "../workspaces/git.ts";
import {
  accessibleRealpath,
  ProjectTargetError,
  RepositoryNotApproved,
  within,
  type Workspaces,
} from "../workspaces/workspace.ts";
import { ProjectApprovals } from "./approvals.ts";
import {
  ProjectGit,
  type CheckoutState,
  type GitReadMode,
  type ProjectTarget,
} from "./project-git.ts";
import { projectRoots } from "./schema.ts";

const realpathOrSame = (path: string) => realpath(path).catch(() => path);

/** Registering a parent as one project would revoke access to its children. */
export const parentApprovalConflict =
  "This folder is approved as a parent. Choose a Git repository inside it.";

/**
 * Rejects folders that would expose the admin token or a user's whole account.
 * A Git root has its own rules, since it is rarely chosen by accident.
 */
export async function assertPlainFolderAllowed(folder: string) {
  const home = await realpathOrSame(homedir());

  const windows = await windowsFolderProblem(folder);

  if (
    dirname(folder) === folder ||
    within(folder, home) ||
    windows === "too-broad"
  ) {
    throw new ProjectTargetError(
      `${folder} is too broad to add. Choose a more specific folder.`,
    );
  }

  const data = await realpathOrSame(dataDirectory());

  if (within(folder, data) || within(data, folder) || windows === "own-data") {
    throw new ProjectTargetError(
      `${folder} includes Subagent Platform's own data. Choose a different folder.`,
    );
  }
}

/** Resolve an approved project or, for a standalone worker, its configured roots. */
export function projectRepository(
  { projects, workspaces }: { projects?: Projects; workspaces: Workspaces },
  path: string,
) {
  return projects ? projects.resolve(path) : workspaces.repository(path);
}

/** The approved project folder a request names, if any. Unapproved or unknown folders are undefined. */
export async function approvedFolder(
  context: Parameters<typeof projectRepository>[0],
  path?: string,
) {
  return path
    ? projectRepository(context, path).catch(() => undefined)
    : undefined;
}

async function checkoutState(repository: string): Promise<CheckoutState> {
  if (await missingCheckout(repository)) return { missing: true };
  const git = await gitState(repository);

  return git === "none"
    ? { git }
    : { git, ...(await readLinkedCheckout(repository)) };
}

/** Saved approvals and the Git checkouts they cover. Task arguments never grant access. */
export class Projects {
  readonly approvals: ProjectApprovals;
  private gitStates = new ProjectGit(
    (repository, linked) => this.readGit(repository, linked),
    () => this.onChange(false),
  );

  /** `onChange` reports access changes and updates to the displayed projects. */
  constructor(
    private database: Database,
    private workspaces: Workspaces,
    private onChange: (accessChanged: boolean) => void = () => {},
  ) {
    this.approvals = new ProjectApprovals(database);
    this.refresh();
  }

  private refresh() {
    const roots = this.database.orm
      .select()
      .from(projectRoots)
      .orderBy(projectRoots.path)
      .all();

    this.workspaces.allowedRoots = roots.map((r) => r.path);

    this.workspaces.exactRoots = roots
      .filter((r) => r.kind === "repository")
      .map((r) => r.path);

    this.gitStates.reconcile(roots);

    return roots;
  }

  /** An exact approval must not follow a changed link or replace a parent grant. */
  async register(
    path: string,
    kind: "repository" | "parent" = "repository",
    exact = false,
    name?: string,
  ) {
    if (!isAbsolute(path)) {
      throw new Error("Registration requires an absolute path");
    }

    const actual = await accessibleRealpath(path);

    if (exact && actual !== path) {
      throw new Error(
        `${path} now leads to ${actual}. Restore the original folder to add it again.`,
      );
    }

    if (kind === "repository") {
      const root = await gitWorkTreeRoot(actual);

      if (root === undefined) {
        await assertPlainFolderAllowed(actual);
      } else if (root !== actual) {
        throw new Error(
          `${actual} is inside the Git repository ${root}. Add ${root} instead.`,
        );
      }
    }

    const revision = randomUUID();

    // Panels open across an update use already_registered to skip duplicate Undo steps.
    const previous = this.database.transaction(() => {
      const saved = this.registeredKind(actual);
      if (saved === kind) return saved;
      if (exact && saved) throw new ProjectTargetError(parentApprovalConflict);

      this.database.orm
        .insert(projectRoots)
        .values({ path: actual, kind, revision, name })
        .onConflictDoUpdate({
          target: projectRoots.path,
          set: { kind, revision },
        })
        .run();

      if (saved) this.pruneApprovals();

      return saved;
    });

    this.refresh();
    if (previous !== kind) this.onChange(true);

    return {
      repository: actual,
      kind,
      ...(previous
        ? { already_registered: true }
        : { grant_revision: revision }),
    };
  }

  list() {
    return this.refresh().map((r) => ({
      repository: r.path,
      name: r.name ?? basename(r.path),
      kind: r.kind,
    }));
  }

  /** Explicit reads wait for expired probes. The panel waits only on first use. */
  async listWithGit() {
    await this.prepareGit("list");

    return this.currentWithGit("list");
  }

  /** Start reads before assembling the synchronous view. */
  async prepareGit(mode: GitReadMode) {
    const roots = this.refresh();

    await Promise.all(
      roots
        .filter((row) => row.kind === "repository")
        .map((row) => this.gitStates.prepare(row.path, mode)),
    );
  }

  /** Join the latest display state to live approvals at the view's revision. */
  currentWithGit(mode: GitReadMode = "panel"): ProjectTarget[] {
    const registered = this.list();
    const roots = new Set(registered.map((row) => row.repository));
    const inherited: ProjectTarget[] = [];

    const rows = registered.map((project) => {
      if (project.kind !== "repository") return project;

      const known = this.gitStates.current(project.repository, mode);

      if (!known) return project;

      for (const row of known.worktrees) {
        if (!roots.has(row.repository)) inherited.push(row);
      }

      return { ...project, ...known.state };
    });

    return [...rows, ...inherited];
  }

  private async readGit(repository: string, linked: boolean) {
    const state = await checkoutState(repository);
    const worktrees: ProjectTarget[] = [];

    if (linked && state.git && state.git !== "none" && !state.project) {
      const links = await listedWorktrees(repository);

      for (const { path, branch, hasCommit } of links) {
        if (within(this.workspaces.root, path)) continue;

        try {
          if ((await realpath(path)) !== path) continue;
          await assertPlainFolderAllowed(path);
          if (!(await worktreeMain(path, [repository]))) continue;
        } catch {
          continue;
        }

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

  private registered(wanted: Set<string>) {
    return this.refresh()
      .filter((row) => row.kind === "repository" && wanted.has(row.path))
      .map((row) => row.path);
  }

  /** A destructive review covers the entire set. Never silently shrink it. */
  async missingRegistrations(paths: string[], requireAll: boolean) {
    const missing = new Set<string>();

    await Promise.all(
      this.registered(new Set(paths)).map(async (path) => {
        if (await missingCheckout(path)) missing.add(path);
      }),
    );

    if (requireAll && this.registered(missing).length !== paths.length) {
      throw new Error(
        "A folder returned or its approval changed. Review missing folders again.",
      );
    }

    return missing;
  }

  /** Recheck the reviewed set. Delete only exact repository keys, never parent grants. */
  async removeMissing(
    paths: string[],
    requireAll: boolean,
    beforeRemove?: (repositories: string[]) => void,
  ) {
    const missing = await this.missingRegistrations(paths, requireAll);

    const removed = this.database.transaction(() => {
      // An approval can change while the filesystem checks run.
      const keys = this.registered(missing);

      if (requireAll && keys.length !== paths.length) {
        throw new Error(
          "Project approvals changed. Review missing folders again.",
        );
      }

      beforeRemove?.(keys);

      if (keys.length) {
        this.database.orm
          .delete(projectRoots)
          .where(inArray(projectRoots.path, keys))
          .run();

        this.pruneApprovals();
      }

      return keys;
    });

    this.refresh();
    if (removed.length) this.onChange(true);

    return { removed };
  }

  rename(repository: string, name: string) {
    const trimmed = name.trim();

    if (!trimmed || trimmed.length > 200) {
      throw new Error("Project name must contain 1 to 200 characters");
    }

    const result = this.database.orm
      .update(projectRoots)
      .set({ name: trimmed })
      .where(eq(projectRoots.path, repository))
      .run();

    if (!result.changes) throw new Error("Project is no longer registered");
    this.onChange(false);

    return { repository, name: trimmed };
  }

  /**
   * Registry identity is used directly so missing directories can still be
   * removed. Another spelling of a saved root, such as a symlink, removes the
   * root it resolves to, so a removal never leaves the approval in place.
   * Exact removal keeps a changed symlink from redirecting a reviewed saved key.
   * An absent root is a no-op unless Undo or Redo supplied a revision.
   * A stale revision fails without changing the current approval.
   */
  remove(repository: string, exact = false, expectedRevision?: string) {
    const revision = expectedRevision
      ? eq(projectRoots.revision, expectedRevision)
      : undefined;

    const remove = (path: string) =>
      this.database.orm
        .delete(projectRoots)
        .where(and(eq(projectRoots.path, path), revision))
        .returning({ grant_revision: projectRoots.revision })
        .get();

    const removed = this.database.transaction(() => {
      let row = remove(repository);

      if (!row && expectedRevision) {
        throw new Error("The project approval changed.");
      }

      if (!row && !exact) {
        let path;

        try {
          path = realpathSync(repository);
        } catch {}

        if (path) row = remove(path);
      }

      this.pruneApprovals();

      return row;
    });

    this.onChange(true);

    return { repository, ...removed };
  }

  /** Only the grant at this path, excluding inherited access. */
  registeredKind(repository: string) {
    return this.refresh().find((row) => row.path === repository)?.kind;
  }

  /** Folder trust requires an individual registration at the canonical path. */
  assertRegisteredRepository(path: string, canonical = path) {
    if (path !== canonical || this.registeredKind(path) !== "repository") {
      throw new Error(
        "Choose an individually registered project in Manage projects.",
      );
    }
  }

  private pruneApprovals() {
    const roots = this.refresh();
    this.approvals.prune((path, main) => !!this.grant(path, main, roots));
  }

  /** Whether saved approvals cover a checkout, directly or through its main checkout. */
  covers(repository: string, main?: string | null) {
    return !!this.grant(repository, main);
  }

  private grant(
    repository: string,
    main?: string | null,
    roots = this.refresh(),
  ) {
    return roots.find((root) =>
      root.kind === "repository"
        ? root.path === repository || root.path === main
        : within(root.path, repository),
    );
  }

  /** Read saved approvals again inside the write transaction to catch revocation. */
  private assertApproved(actual: string, inheritedFrom?: string) {
    const approved = this.grant(actual, inheritedFrom);

    if (!approved) {
      throw new RepositoryNotApproved(
        actual,
        "Repository outside allowed roots (register this repository or approve its parent)",
      );
    }

    return approved.revision ?? approved.path;
  }

  async resolve(path: string) {
    return (await this.access(path)).repository;
  }

  /** Only a freshly verified link can supply a main checkout for the recheck. */
  async access(path: string) {
    if (!isAbsolute(path)) throw new Error("Use an absolute repository path");
    this.refresh();

    const { repository, inheritedFrom } = await this.workspaces.access(path);

    if (inheritedFrom) await assertPlainFolderAllowed(repository);
    const grant = this.assertApproved(repository, inheritedFrom);

    const check = () => {
      if (this.assertApproved(repository, inheritedFrom) !== grant) {
        throw new Error("Project access changed. Review this checkout again.");
      }
    };

    return { repository, inheritedFrom, grant, check };
  }
}
