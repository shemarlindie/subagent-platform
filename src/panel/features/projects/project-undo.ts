import type { Project, Snapshot } from "../../app/state/types.ts";
import { quote, type UndoEntry } from "../../app/state/undo-history.ts";
import type { Registration } from "./types.ts";

interface ProjectUndoContext {
  tool<T>(name: string, args: Record<string, unknown>): Promise<T>;
  patch(patch: Partial<Snapshot>): void;
}

type Grant = { revision: string | null };

const folderName = (repository: string) =>
  repository.split(/[\\/]/).findLast(Boolean) ?? repository;

const projectName = (project: Project) =>
  project.name ?? folderName(project.repository);

/** Project history shares a revision only between steps for the same approval. */
export function projectUndoSteps(context: ProjectUndoContext) {
  const active = new Map<string, Grant>();

  async function reload() {
    const projects = await context.tool<Project[]>("list_projects", {});
    context.patch({ projects, projectsLoaded: true });
  }

  async function add({ repository, name }: Project, grant: Grant) {
    const { grant_revision } = await context.tool<Registration>(
      "app_register_project",
      {
        repository,
        exact: true,
        ...(name && name !== folderName(repository) && { name }),
      },
    );

    if (!grant_revision) {
      throw new Error("This project is already approved.");
    }

    grant.revision = grant_revision;
    active.set(repository, grant);
    await reload();
  }

  async function remove(repository: string, grant: Grant) {
    await context.tool("app_remove_project", {
      repository,
      grant_revision: grant.revision,
      delete_tasks: false,
    });

    active.delete(repository);
    await reload();
  }

  async function setName(repository: string, name: string) {
    await context.tool("app_rename_project", { repository, name });
    await reload();
  }

  function addition(project: Project, revision: string): UndoEntry {
    const grant = { revision };
    active.set(project.repository, grant);

    return {
      label: `Added project ${quote(projectName(project))}`,
      undo: () => remove(project.repository, grant),
      redo: () => add(project, grant),
    };
  }

  function rename(
    before: Project | undefined,
    name: string,
  ): UndoEntry | undefined {
    if (!before) return undefined;
    const was = projectName(before);
    const now = name.trim();
    if (now === was) return undefined;

    return {
      label: `Renamed project ${quote(was)} to ${quote(now)}`,
      undo: () => setName(before.repository, was),
      redo: () => setName(before.repository, now),
    };
  }

  /** Null identifies a legacy grant. No revision means nothing can be restored. */
  function removal(
    before: Project | undefined,
    removed?: string | null,
  ): UndoEntry | undefined {
    if (!before) return undefined;
    const { repository } = before;
    const current = active.get(repository);
    active.delete(repository);

    if (removed === undefined || before.missing || before.kind === "parent") {
      return undefined;
    }

    // Another panel may have replaced the approval between Add and Remove.
    const grant =
      current?.revision === removed ? current : { revision: removed };

    return {
      label: `Removed project ${quote(projectName(before))}`,
      toast: true,
      undo: () => add(before, grant),
      redo: () => remove(repository, grant),
    };
  }

  return { addition, rename, removal };
}
