import { parentPort, workerData } from "node:worker_threads";

import { generate, pull } from "drizzle-kit/cli";

const { url, out, hints } = workerData;
const kit = { dialect: "sqlite", out };

// SQL migrations manage task_search because it is an FTS5 virtual table.
const base = await pull({ ...kit, url, tablesFilter: "!task_search" });

const result =
  base.status === "ok"
    ? await generate({
        ...kit,
        schema: "./src/core/service/features/**/schema.ts",
        hints,
      })
    : base;

parentPort.postMessage(result);
