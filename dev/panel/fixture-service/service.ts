// Node-side fixture service for the panel dev host. Vite loads this module with
// ssrLoadModule (see vite.config.ts) and answers FIXTURE_SERVICE_TOOLS with the
// real service code: a Store in a temporary SQLite file, seeded with the preview
// fixture tasks, and callTool with user authority, as the console calls it.
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { Control } from "../../../src/core/service/features/tasks/runtime/control.ts";
import { Store } from "../../../src/core/service/features/tasks/storage/store.ts";
import { Workspaces } from "../../../src/core/service/features/workspaces/workspace.ts";
import { callTool } from "../../../src/core/service/platform/server/tools.ts";
import { eventPayload } from "../../../src/core/shared/events/payload.ts";
import { isImageVisual } from "../../../src/core/shared/tasks/visual.ts";
import { codexHost } from "../../../src/hosts/codex/service/host.ts";
import { FIXTURE_SERVICE_TOOLS } from "../host/host-helpers.ts";
import { previewAttachments } from "../scenarios/attachment-scenarios.ts";
import { previewEvents, previewTasks } from "../scenarios/fixtures.ts";
import { viewedImageFiles } from "../scenarios/viewed-image-scenarios.ts";
import { previewVisualFiles } from "../scenarios/visual-files.ts";

type FixtureStore = {
  store: Store;
  control: Control;
  directory: string;
};

// The store outlives this module, which Vite re-runs after a source edit.
const shared = globalThis as {
  __fixtureStore?: FixtureStore;
  __fixtureStoreCleanup?: boolean;
};

/** Closes the store and removes its files. Windows can't delete an open database. */
export function closeFixtureService() {
  const fixture = shared.__fixtureStore;
  if (!fixture) return;
  delete shared.__fixtureStore;
  fixture.store.close();
  rmSync(fixture.directory, { recursive: true, force: true });
}

// Seed a new store with the new code after a reload.
closeFixtureService();

const attachmentFiles = join(
  import.meta.dirname,
  "../scenarios/attachment-files",
);

/** Stores the fixture attachments. One has no file, as if removed by hand. */
function seedAttachments(control: Control) {
  for (const [taskId, attachments] of Object.entries(previewAttachments)) {
    const folder = control.attachments.folder(taskId);
    mkdirSync(folder, { recursive: true });

    for (const { content, asset, ...attachment } of attachments) {
      const target = join(folder, attachment.file);

      if (asset) {
        copyFileSync(join(attachmentFiles, asset), target);
      } else if (content !== undefined) {
        writeFileSync(target, content);
      }
    }

    control.attachments.save(
      taskId,
      attachments.map(
        ({ content: _, asset: _asset, ...attachment }) => attachment,
      ),
    );
  }
}

/**
 * Stores the fixture visuals' files in their tasks' data folders and records
 * their versions. A version without content has no file.
 */
function seedVisuals(control: Control) {
  for (const event of previewEvents) {
    const data = eventPayload(event, "agent.visual");
    if (!data || !("file" in data)) continue;
    const { file, mime_type } = data;
    const content = previewVisualFiles.get(`${event.task_id}/${file}`);

    if (content !== undefined) {
      const path = control.visuals.path(event.task_id, file);
      mkdirSync(dirname(path), { recursive: true });

      writeFileSync(
        path,
        Buffer.from(content, isImageVisual(mime_type) ? "base64" : "utf8"),
      );
    }

    const task = previewTasks.find(({ id }) => id === event.task_id);
    if (task) control.store.event(task, "agent.visual", data);
  }
}

/** Where the fixture store keeps the file of a viewed image's path. */
const viewedImagePath = (directory: string, path: string) =>
  join(directory, "viewed", path);

/** Stores the viewed images' files and records their events with real paths. */
function seedViewedImages({ store, directory }: FixtureStore) {
  for (const event of previewEvents) {
    const viewed = eventPayload(event, "tool.completed")?.viewed_image;
    const task = previewTasks.find(({ id }) => id === event.task_id);
    if (!viewed || !task) continue;
    const path = viewedImagePath(directory, viewed);
    const file = viewedImageFiles.get(viewed);

    if (file) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, file.content, "base64");
      if (file.bytes) truncateSync(path, file.bytes);
    }

    store.event(task, "tool.completed", {
      name: "View image",
      viewed_image: path,
    });
  }
}

function fixtureStore() {
  if (shared.__fixtureStore) return shared.__fixtureStore;
  const directory = mkdtempSync(join(tmpdir(), "panel-fixture-service-"));
  const store = new Store(join(directory, "fixtures.sqlite"));
  const workspaces = new Workspaces(join(directory, "worktrees"), []);

  const control = new Control(store, workspaces, new Map());

  const fixture = { store, control, directory };
  shared.__fixtureStore = fixture;

  for (const task of previewTasks) store.save(structuredClone(task));
  seedAttachments(control);
  seedVisuals(control);
  seedViewedImages(fixture);

  return fixture;
}

// Registered once across reloads. It removes whichever store is current.
if (!shared.__fixtureStoreCleanup) {
  shared.__fixtureStoreCleanup = true;
  process.once("exit", closeFixtureService);
}

export async function fixtureServiceTool(
  name: string,
  args: Record<string, unknown>,
) {
  if (!FIXTURE_SERVICE_TOOLS.includes(name)) {
    throw new Error(`The fixture service does not serve ${name}`);
  }

  const fixture = fixtureStore();
  const task = previewTasks.find((task) => task.id === args.task_id);

  return callTool(
    fixture.control,
    task?.owner ?? "preview",
    name,
    name === "app_get_viewed_image"
      ? { ...args, path: viewedImagePath(fixture.directory, String(args.path)) }
      : args,
    codexHost,
    "user",
  );
}
