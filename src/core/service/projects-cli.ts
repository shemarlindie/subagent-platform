import { resolve } from "node:path";

import { Projects } from "./features/projects/projects.ts";
import { Store } from "./features/tasks/storage/store.ts";
import { Workspaces } from "./features/workspaces/workspace.ts";
import { backUpBeforeMigrating } from "./platform/database/backup.ts";
import { dataDirectory } from "./platform/service/environment.ts";
import { ensureDataDirectory } from "./platform/service/private-storage.ts";
import { databasePath, worktreeRoot } from "./platform/service/runtime.ts";

const data = dataDirectory();
ensureDataDirectory(data);
await backUpBeforeMigrating(databasePath(data));
const store = new Store(databasePath(data));

try {
  const projects = new Projects(
    store.database,
    new Workspaces(worktreeRoot(data), []),
  );

  const [command, path] = process.argv.slice(2);

  if (command === "list") {
    console.log(JSON.stringify(await projects.listWithGit(), null, 2));
  } else if ((command === "register" || command === "approve-parent") && path) {
    console.log(
      JSON.stringify(
        await projects.register(
          resolve(path),
          command === "approve-parent" ? "parent" : "repository",
        ),
      ),
    );
  } else {
    throw new Error(
      "Usage: projects-cli.js list | register <folder> | approve-parent <directory>",
    );
  }
} finally {
  store.close();
}
