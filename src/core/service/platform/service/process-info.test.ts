import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { test } from "vitest";

import { testDirectory } from "../../../../../tests/support/helpers.ts";
import {
  isExtensionService,
  isSameProcess,
  type ProcessInfo,
} from "./process-info.ts";

test("process identity includes the command line and executable path", () => {
  const owner = {
    pid: 42,
    name: "node",
    executablePath: "/usr/local/bin/node",
    commandLine: "node src/main.ts",
    startedAt: "Wed Oct 7 12:00:00 2026",
  };

  assert.equal(
    isSameProcess(owner, { ...owner, executablePath: undefined }),
    true,
  );

  assert.equal(
    isSameProcess(owner, { ...owner, commandLine: "node other.js" }),
    false,
  );

  assert.equal(
    isSameProcess(owner, { ...owner, executablePath: "/other/node" }),
    false,
  );

  assert.equal(
    isSameProcess(owner, { ...owner, startedAt: "Wed Oct 7 12:01:00 2026" }),
    false,
  );
});

test("requires an exact recorded start time and command line", async (t) => {
  const directory = await testDirectory(t, "service-owner-");

  const owner: ProcessInfo = {
    pid: 42,
    name: "node",
    commandLine: "node --import tsx src/main.ts",
    startedAt: "boot-id:1234",
  };

  const metadata = join(directory, "service.json");
  const lock = join(directory, "service.pid");
  await writeFile(metadata, JSON.stringify(owner));

  assert.equal(isExtensionService(owner, lock), true);

  for (const changed of [
    { commandLine: "node another-process.js" },
    { startedAt: "boot-id:5678" },
    { name: "vim" },
  ]) {
    assert.equal(isExtensionService({ ...owner, ...changed }, lock), false);
  }

  for (const incomplete of [
    null,
    { pid: owner.pid, commandLine: owner.commandLine },
  ]) {
    await writeFile(metadata, JSON.stringify(incomplete));
    assert.equal(isExtensionService(owner, lock), false);
  }
});
