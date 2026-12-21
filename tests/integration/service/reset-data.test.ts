import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { expect, test, type TestContext } from "vitest";

import { isProcessRunning } from "../../../src/core/service/platform/service/process-info.ts";
import { testDirectory } from "../../support/helpers.ts";
import { freePort, serviceEnv, stopService } from "../../support/service.ts";

async function state(t: TestContext) {
  const data = await testDirectory(t, "reset-service-");
  writeFileSync(join(data, "keep-me"), "old state");

  return data;
}

async function reset(data: string, answer: string, port = 17317) {
  const child = spawn(
    process.execPath,
    ["--import", "tsx", "dev/service/reset-data.ts"],
    {
      env: serviceEnv({ data, port }),
      stdio: ["pipe", "pipe", "pipe"],
      timeout: 15_000,
    },
  );

  let output = "";

  child.stderr.on("data", (chunk: Buffer) => {
    output += chunk.toString();
  });

  child.stdout.on("data", (chunk: Buffer) => {
    if (chunk.toString().includes('Type "reset"')) {
      child.stdin.end(`${answer}\n`);
    }
  });

  const [code] = await once(child, "exit");

  return { code, output };
}

test("declining preserves data", async (t) => {
  const data = await state(t);
  expect((await reset(data, "no")).code).toBe(0);
  expect(readFileSync(join(data, "keep-me"), "utf8")).toBe("old state");
});

test("resets a stopped service without starting it", async (t) => {
  const data = await state(t);
  expect((await reset(data, "reset")).code).toBe(0);
  expect(readdirSync(data)).toEqual([]);
});

test("requires a clean stop before resetting a running service", async (t) => {
  const data = await testDirectory(t, "reset-running-service-");
  const service = { data, port: await freePort() };

  const child = spawn(process.execPath, [resolve("dist/main.js")], {
    env: serviceEnv(service),
    stdio: "ignore",
  });

  t.onTestFinished(async () => {
    try {
      if (existsSync(join(data, "service.pid"))) await stopService(service);
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
        await once(child, "exit");
      }
    }
  });

  const ready = () =>
    fetch(`http://127.0.0.1:${service.port}/health`)
      .then((response) => response.ok)
      .catch(() => false);

  await expect.poll(ready, { timeout: 10_000 }).toBe(true);
  const oldPid = Number(readFileSync(join(data, "service.pid"), "utf8"));
  writeFileSync(join(data, "discard-me"), "old state");

  const { code, output } = await reset(data, "reset", service.port);

  if (process.platform === "win32") {
    expect(code).toBe(1);
    expect(output).toContain("Stop the Windows service");
    expect(isProcessRunning(oldPid)).toBe(true);
    expect(readFileSync(join(data, "discard-me"), "utf8")).toBe("old state");

    return;
  }

  expect(code, output).toBe(0);
  expect(isProcessRunning(oldPid)).toBe(false);
  expect(existsSync(join(data, "discard-me"))).toBe(false);
  await expect.poll(ready, { timeout: 10_000 }).toBe(true);

  expect(Number(readFileSync(join(data, "service.pid"), "utf8"))).not.toBe(
    oldPid,
  );
});
