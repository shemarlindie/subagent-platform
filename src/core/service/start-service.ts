// The launcher runs this entry in a short WSL session. It starts the service
// detached, prints its process ID and exits.
import { json } from "node:stream/consumers";

import {
  spawnService,
  type StartRequest,
} from "./platform/service/service-process.ts";

const child = spawnService((await json(process.stdin)) as StartRequest);

child.once("spawn", () => {
  console.log(child.pid);
});

child.once("error", (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
