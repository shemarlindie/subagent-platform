import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

import { test } from "vitest";

import { isServiceVariable } from "../../../src/core/service/platform/service/environment.ts";
import {
  challengeHeader,
  healthProof,
} from "../../../src/core/service/platform/service/health-proof.ts";
import { serveTestServer, testDirectory } from "../../support/helpers.ts";

const exec = promisify(execFile);
const script = pathToFileURL(resolve("scripts/dev-plugin-service.mjs")).href;

test("requires consent to stop a plugin service and leaves development services alone", async (t) => {
  const data = await testDirectory(t, "dev-plugin-service-");
  const token = "dev-plugin-test-token-not-a-real-credential";
  let launcher = "stdio";
  let drains = 0;

  const server = createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");

    if (req.url === "/health") {
      res.end(
        JSON.stringify({
          service: "subagent-platform",
          status: "ok",
          launcher,
          proof: healthProof(token, String(req.headers[challengeHeader])),
        }),
      );
    } else if (req.method === "POST" && req.url === "/api/service/drain") {
      assert.equal(req.headers.authorization, "Bearer " + token);
      drains++;

      res
        .writeHead(202)
        .end(JSON.stringify({ status: "draining", running: 0 }));
    } else {
      res.writeHead(404).end();
    }
  });

  const origin = await serveTestServer(t, server);

  await writeFile(
    join(data, "service.json"),
    JSON.stringify({
      origin,
      pid: process.pid,
      startedAt: "fixture",
    }),
  );

  await writeFile(join(data, "admin-token"), token);

  /** Offers to stop the service without a terminal and returns the output. */
  const offer = async (requested: boolean) => {
    const { stdout } = await exec(
      process.execPath,
      [
        "--import",
        import.meta.resolve("tsx"),
        "--input-type=module",
        "--eval",
        `import { offerDrain } from ${JSON.stringify(script)};
process.exitCode = (await offerDrain("Stop it?", ${requested})) ? 0 : 1;`,
      ],
      {
        env: {
          ...Object.fromEntries(
            Object.entries(process.env).filter(
              ([key]) => !isServiceVariable(key),
            ),
          ),
          SUBAGENT_PLATFORM_DATA: data,
        },
      },
    );

    return stdout;
  };

  assert.match(await offer(false), /rerun with --stop-service/);
  assert.equal(drains, 0);
  await offer(true);
  assert.equal(drains, 1);

  launcher = "foreground";
  await assert.rejects(offer(true), /wasn't started by the plugin/);
  assert.equal(drains, 1);
});
