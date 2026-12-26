import { randomUUID } from "node:crypto";
import { realpathSync, statSync } from "node:fs";

import { and, eq } from "drizzle-orm";

import type { ProjectApproval } from "../../../shared/projects/project-approval.ts";
import type { Database } from "../../platform/database/database.ts";
import { projectApprovals } from "./schema.ts";

type Key = Pick<ProjectApproval, "provider" | "repository"> & { owner: string };

function match({ owner, provider, repository }: Key) {
  return and(
    eq(projectApprovals.owner, owner),
    eq(projectApprovals.provider, provider),
    eq(projectApprovals.repository, repository),
  );
}

/** A path alone can start naming a different checkout between review and launch. */
export function checkoutIdentity(repository: string) {
  if (realpathSync.native(repository) !== repository) {
    throw new Error("The checkout path changed. Review the project again.");
  }

  const { dev, ino, birthtimeNs } = statSync(repository, { bigint: true });

  return [dev, ino, birthtimeNs].join("/");
}

/** Local user decisions. Only a first-use confirmation can create a grant. */
export class ProjectApprovals {
  constructor(private database: Database) {}

  list(owner: string): ProjectApproval[] {
    return this.database.orm
      .select({
        provider: projectApprovals.provider,
        repository: projectApprovals.repository,
        servers: projectApprovals.servers,
        version: projectApprovals.version,
      })
      .from(projectApprovals)
      .where(eq(projectApprovals.owner, owner))
      .orderBy(projectApprovals.provider, projectApprovals.repository)
      .all();
  }

  get(key: Key, identity: string) {
    const row = this.database.orm
      .select()
      .from(projectApprovals)
      .where(match(key))
      .get();

    if (!row || row.identity === identity) return row;
    this.change(key, row.version, null);

    return undefined;
  }

  /** Call in the same transaction as the access and review checks. */
  allow(
    key: Key,
    identity: string,
    main: string | undefined,
    servers: boolean,
  ) {
    const result = this.database.orm
      .insert(projectApprovals)
      .values({
        ...key,
        id: randomUUID(),
        identity,
        main,
        servers,
        version: randomUUID(),
      })
      .onConflictDoNothing()
      .run();

    if (!result.changes) {
      throw new Error("Project approval changed. Review the current choice.");
    }
  }

  change(key: Key, version: string, servers: boolean | null) {
    const { orm } = this.database;

    const write =
      servers === null
        ? orm.delete(projectApprovals)
        : orm.update(projectApprovals).set({ servers, version: randomUUID() });

    const result = write
      .where(and(match(key), eq(projectApprovals.version, version)))
      .run();

    if (!result.changes) {
      throw new Error("Project approval changed. Reload the saved choice.");
    }
  }

  /** Removing a root withdraws every owner's grants that lose their last route. */
  prune(covers: (repository: string, main: string | null) => boolean) {
    for (const row of this.database.orm.select().from(projectApprovals).all()) {
      if (!covers(row.repository, row.main)) {
        this.change(row, row.version, null);
      }
    }
  }
}
