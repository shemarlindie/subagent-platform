import assert from "node:assert/strict";

import { test, vi } from "vitest";

import { wslExecutableEnv } from "../../platform/service/service-process.ts";
import { browseProject } from "./project-picker.ts";

type Execute = NonNullable<Parameters<typeof browseProject>[0]>["execute"];

// The picker only uses the resolved stdout, so fakes skip the child-process handle.
const fake = (
  run: (...args: unknown[]) => Promise<{ stdout: string; stderr: string }>,
) => run as unknown as Execute;

test("native folder picker uses a fixed script and preserves folder-name spaces", async () => {
  const calls: unknown[][] = [];

  const result = await browseProject({
    platform: "darwin",
    execute: fake(async (...args) => {
      calls.push(args);

      return { stdout: "/repo/ project with spaces /\n", stderr: "" };
    }),
  });

  assert.deepEqual(result, { repository: "/repo/ project with spaces /" });
  const [call] = calls;
  assert.equal(calls.length, 1);
  assert.ok(call);
  assert.equal(call[0], "/usr/bin/osascript");
  const [flag, script] = call[1] as string[];
  assert.equal(flag, "-e");
  assert.ok(script);
  assert.match(script, /choose folder/);
  assert.match(script, /on error number -128/);
});

test("canceling the Windows picker chooses nothing", async () => {
  const result = await browseProject({
    platform: "win32",
    execute: fake(async () => ({ stdout: "", stderr: "" })),
  });

  assert.equal(result.repository, null);
});

test("a service in WSL uses the Windows picker and adds the folder's Linux path", async () => {
  vi.stubEnv(wslExecutableEnv, "/mnt/c/Windows/System32/wsl.exe");
  let command: unknown;

  const result = await browseProject({
    platform: "linux",
    wsl: { distro: "Ubuntu", drives: [{ drive: "C:", path: "/mnt/c" }] },
    execute: fake(async (path) => {
      command = path;

      return { stdout: "C:\\Users\\me\\repo", stderr: "" };
    }),
  });

  assert.match(
    String(command).replaceAll("\\", "/"),
    /^\/mnt\/c\/Windows\/System32\/.*powershell\.exe$/,
  );

  assert.deepEqual(result, { repository: "/mnt/c/Users/me/repo" });
});

test("unsupported hosts retain manual registration without executing a picker", async () => {
  let executed = false;

  await assert.rejects(
    browseProject({
      platform: "linux",
      execute: fake(async () => {
        executed = true;

        return { stdout: "", stderr: "" };
      }),
    }),
    /absolute folder path/i,
  );

  assert.equal(executed, false);
});

test("picker rejects overlapping requests and releases its lock after errors", async () => {
  const picker = Promise.withResolvers<{ stdout: string; stderr: string }>();

  const pending = browseProject({
    platform: "darwin",
    execute: fake(() => picker.promise),
  });

  await assert.rejects(
    browseProject({
      platform: "darwin",
      execute: fake(async () => ({ stdout: "/repo/second\n", stderr: "" })),
    }),
    /already open/i,
  );

  picker.reject(new Error("osascript failed"));
  await assert.rejects(pending, /osascript failed/);

  assert.deepEqual(
    await browseProject({
      platform: "darwin",
      execute: fake(async () => ({ stdout: "/repo/retry\n", stderr: "" })),
    }),
    { repository: "/repo/retry" },
  );
});
