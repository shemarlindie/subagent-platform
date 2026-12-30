import { randomUUID } from "node:crypto";
import { realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute } from "node:path";

import { and, eq, inArray } from "drizzle-orm";

import { type Database } from "../../platform/database/database.ts";
import { dataDirectory } from "../../platform/service/environment.ts";
import { windowsFolderProblem } from "../../platform/wsl/windows-folders.ts";
import { missingCheckout, worktreeMain } from "../workspaces/checkout.ts";
import { gitWorkTreeRoot } from "../workspaces/git.ts";
import {
  accessibleRealpath,
  ProjectTargetError,
  RepositoryNotApproved,
  within,
  type Workspaces,
} from "../workspaces/workspace.ts";
import { AccessRequests } from "./access-requests.ts";
import { ProjectApprovals } from "./approvals.ts";
import {
  ProjectGit,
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

/** Require a registry for operations that manage saved projects. */
export function projectManager({ projects }: { projects?: Projects }) {
  if (!projects) {
    throw new Error("Project management is unavailable in this service.");
  }

  return projects;
}

interface Registration {
  exact?: boolean;
  name?: string;
  authorize?: () => void;
}

/** Saved approvals and the Git checkouts they cover. Task arguments never grant access. */
export class Projects {
  readonly approvals: ProjectApprovals;
  readonly requests = new AccessRequests(this);
  private gitStates = new ProjectGit(
    (main, path) => this.linkedCheckoutAllowed(main, path),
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

  /** Preserve existing access, including grants inherited from another checkout. */
  async registerExact(repository: string, authorize?: () => void) {
    authorize?.();

    if (await this.resolve(repository).catch(() => undefined)) {
      return authorize?.();
    }

    await this.register(repository, "repository", { exact: true, authorize });
  }

  /** An exact approval must not follow a changed link or replace a parent grant. */
  async register(
    path: string,
    kind: "repository" | "parent" = "repository",
    { exact, name, authorize }: Registration = {},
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
      authorize?.();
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

    if (previous !== kind) {
      this.requests.registered(actual);
      this.onChange(true);
    }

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
  prepareGit(mode: GitReadMode) {
    this.refresh();

    return this.gitStates.prepare(mode);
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

  private async linkedCheckoutAllowed(main: string, path: string) {
    if (within(this.workspaces.root, path)) return false;

    try {
      if ((await realpath(path)) !== path) return false;
      await assertPlainFolderAllowed(path);

      return Boolean(await worktreeMain(path, [main]));
    } catch {
      return false;
    }
  }

  /** Check for missing folders and return a grant recheck for the removal transaction. */
  async missingRegistrations(paths: string[], requireAll: boolean) {
    const wanted = new Set(paths);

    const registered = () =>
      this.refresh().filter(
        (row) => row.kind === "repository" && wanted.has(row.path),
      );

    const missing = new Map<string, string | null>();

    await Promise.all(
      registered().map(async ({ path, revision }) => {
        if (await missingCheckout(path)) missing.set(path, revision);
      }),
    );

    // Only the grant observed before the filesystem check can be removed.
    const current = () => {
      const keys = registered()
        .filter(({ path, revision }) => missing.get(path) === revision)
        .map(({ path }) => path);

      if (requireAll && keys.length !== paths.length) {
        throw new Error(
          "A folder returned or its approval changed. Review missing folders again.",
        );
      }

      return keys;
    };

    if (requireAll) current();

    return current;
  }

  /** Recheck the reviewed set. Delete only exact repository keys, never parent grants. */
  async removeMissing(
    paths: string[],
    requireAll: boolean,
    beforeRemove?: (repositories: string[]) => void,
  ) {
    const current = await this.missingRegistrations(paths, requireAll);

    const removed = this.database.transaction(() => {
      const keys = current();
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

  /** Remove only the saved key, even for missing or redirected folders. Undo and Redo require the original grant. */
  remove(repository: string, expectedRevision?: string) {
    const revision = expectedRevision
      ? eq(projectRoots.revision, expectedRevision)
      : undefined;

    const removed = this.database.transaction(() => {
      const row = this.database.orm
        .delete(projectRoots)
        .where(and(eq(projectRoots.path, repository), revision))
        .returning({ grant_revision: projectRoots.revision })
        .get();

      if (!row && expectedRevision) {
        throw new Error("The project approval changed.");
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

  /** Bind a trust decision to the current registration at the canonical path. */
  assertRegisteredRepository(path: string, canonical = path) {
    const root = this.refresh().find((row) => row.path === path);

    if (path !== canonical || root?.kind !== "repository") {
      throw new Error(
        "Choose an individually registered project in Manage projects.",
      );
    }

    return root.revision ?? root.path;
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
