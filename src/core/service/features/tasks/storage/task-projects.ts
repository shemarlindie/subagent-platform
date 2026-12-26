import { sep } from "node:path";

import { and, eq, isNull, sql } from "drizzle-orm";

import type { Projects } from "../../projects/projects.ts";
import { linkedCheckout, missingCheckout } from "../../workspaces/checkout.ts";
import { tasks, taskWorkspaces } from "./schema.ts";
import type { Store } from "./store.ts";

/** Older services recorded the configured data path even when it was a symlink. */
export function resolveTaskWorktrees(store: Store, from: string, root: string) {
  if (from === root) return;

  const prefix = from + sep;

  store.database.orm.run(sql`
    update ${taskWorkspaces}
    set path = ${root + sep} || substr(path, length(${prefix}) + 1)
    where strategy = 'worktree' and instr(path, ${prefix}) = 1
  `);
}

/**
 * Older rows have no project. Probe each surviving approved checkout once.
 * Leave missing paths unresolved so a later startup can retry a remounted drive.
 */
export async function fillTaskProjects(store: Store, projects: Projects) {
  const { orm } = store.database;

  const unknown = orm
    .selectDistinct({ repository: tasks.repository })
    .from(tasks)
    .where(isNull(tasks.project))
    .all();

  for (const { repository } of unknown) {
    if (await missingCheckout(repository)) continue;
    const approved = await projects.resolve(repository).catch(() => undefined);

    const linked =
      approved === repository ? await linkedCheckout(repository) : undefined;

    orm
      .update(tasks)
      .set({ project: linked?.project ?? repository })
      .where(and(isNull(tasks.project), eq(tasks.repository, repository)))
      .run();
  }
}
