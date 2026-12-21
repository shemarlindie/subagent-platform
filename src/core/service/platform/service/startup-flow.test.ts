import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { beforeEach, test, vi, type TestContext } from "vitest";

import { testDirectory } from "../../../../../tests/support/helpers.ts";
import type { AppHostAdapter } from "../host/host-adapter.ts";
import { ExistingServiceError } from "./lease.ts";
import type { ProcessInfo } from "./process-info.ts";
import { startService } from "./startup.ts";

const mocks = vi.hoisted(() => ({
  serve: vi.fn(async () => undefined),
  inspectProcess: vi.fn((_pid: number): unknown => undefined),
  isExtensionService: vi.fn((_owner: unknown, _lockFile: string) => false),
  isProcessRunning: vi.fn((_pid: number) => false),
  isSameProcess: vi.fn((_first: unknown, _second: unknown) => false),
  createInterface: vi.fn(),
}));

vi.mock("./serve.ts", () => ({ serve: mocks.serve }));

// serve is mocked, so the host is only passed through.
const host = {} as AppHostAdapter;

vi.mock("./process-info.ts", () => ({
  inspectProcess: mocks.inspectProcess,
  isExtensionService: mocks.isExtensionService,
  isProcessRunning: mocks.isProcessRunning,
  isSameProcess: mocks.isSameProcess,
}));

vi.mock("node:readline/promises", () => ({
  createInterface: mocks.createInterface,
}));

function setTerminalInput(t: TestContext) {
  const inputTTY = Object.getOwnPropertyDescriptor(process.stdin, "isTTY");
  const outputTTY = Object.getOwnPropertyDescriptor(process.stdout, "isTTY");
  const exitCode = process.exitCode;

  Object.defineProperty(process.stdin, "isTTY", {
    configurable: true,
    value: true,
  });

  Object.defineProperty(process.stdout, "isTTY", {
    configurable: true,
    value: true,
  });

  t.onTestFinished(() => {
    if (inputTTY) Object.defineProperty(process.stdin, "isTTY", inputTTY);
    else Reflect.deleteProperty(process.stdin, "isTTY");

    if (outputTTY) Object.defineProperty(process.stdout, "isTTY", outputTTY);
    else Reflect.deleteProperty(process.stdout, "isTTY");

    process.exitCode = exitCode;
  });
}

const owner: ProcessInfo = {
  pid: process.pid + 1000,
  name: "node",
  executablePath: process.execPath,
  commandLine: "node src/main.ts",
  startedAt: "started-at-test-value",
};

async function setup(t: TestContext, answer?: string) {
  const directory = await testDirectory(t, "service-startup-flow-");

  const lockFile = join(directory, "service.pid");
  await writeFile(lockFile, String(owner.pid));

  const readline = {
    close: vi.fn(),
    off: vi.fn(),
    once: vi.fn(),
    question: vi.fn(
      async (_prompt: string): Promise<string | undefined> => answer,
    ),
  };

  mocks.serve
    .mockRejectedValueOnce(new ExistingServiceError(owner.pid, lockFile))
    .mockResolvedValueOnce(undefined);

  mocks.inspectProcess.mockReturnValue(owner);
  mocks.isExtensionService.mockReturnValue(true);
  mocks.isProcessRunning.mockReturnValue(false);
  mocks.isSameProcess.mockReturnValue(true);
  mocks.createInterface.mockReturnValue(readline);

  vi.spyOn(console, "error").mockImplementation(() => {});

  const stderrWrite = vi
    .spyOn(process.stderr, "write")
    .mockImplementation(() => true);

  setTerminalInput(t);

  return { readline, stderrWrite };
}

beforeEach(() => {
  vi.resetAllMocks();
});

test.runIf(process.platform === "win32")(
  "Windows reports the verified service without offering a force stop",
  async (t) => {
    const { readline, stderrWrite } = await setup(t, "yes");
    const kill = vi.spyOn(process, "kill").mockReturnValue(true);
    await startService({ hosts: [host], registrations: [] });

    const output = stderrWrite.mock.calls
      .map(([chunk]) => String(chunk))
      .join("");

    assert.match(output, /This service owns the lock/);
    assert.ok(output.includes("Stop-Process -Id " + owner.pid));
    assert.equal(readline.question.mock.calls.length, 0);
    assert.equal(kill.mock.calls.length, 0);
    assert.equal(process.exitCode, 1);
  },
);

const signalTest = test.skipIf(process.platform === "win32");

signalTest(
  "does not signal the verified owner unless the user confirms",
  async (t) => {
    const { readline } = await setup(t, "n");
    const kill = vi.spyOn(process, "kill");

    await startService({ hosts: [host], registrations: [] });

    assert.equal(
      readline.question.mock.calls[0]?.[0],
      "\nSend SIGTERM to this process and retry startup? [y/N] ",
    );

    assert.equal(kill.mock.calls.length, 0);
    assert.equal(mocks.serve.mock.calls.length, 1);
    assert.equal(process.exitCode, 1);
  },
);

signalTest(
  "sends SIGTERM only after confirmation and retries startup",
  async (t) => {
    const { readline, stderrWrite } = await setup(t, "yes");
    const kill = vi.spyOn(process, "kill").mockReturnValue(true);

    await startService({ hosts: [host], registrations: [], network: true });

    const expected = { hosts: [host], registrations: [], network: true };
    assert.deepEqual(mocks.serve.mock.calls, [[expected], [expected]]);
    assert.deepEqual(kill.mock.calls, [[owner.pid, "SIGTERM"]]);
    assert.equal(readline.close.mock.calls.length, 1);

    assert.match(
      stderrWrite.mock.calls.map(([chunk]) => String(chunk)).join(""),
      new RegExp(`Process ${owner.pid} stopped; retrying startup\\.\\n\\n`),
    );
  },
);

signalTest(
  "does not signal if process identity changes after confirmation",
  async (t) => {
    const { readline } = await setup(t, "yes");

    mocks.inspectProcess
      .mockReset()
      .mockReturnValueOnce(owner)
      .mockReturnValueOnce({ ...owner, startedAt: "different-process" });

    mocks.isSameProcess.mockReturnValue(false);
    const kill = vi.spyOn(process, "kill");

    await startService({ hosts: [host], registrations: [] });

    assert.equal(readline.question.mock.calls.length, 1);
    assert.equal(kill.mock.calls.length, 0);
    assert.equal(mocks.serve.mock.calls.length, 1);
    assert.equal(process.exitCode, 1);
  },
);

signalTest(
  "an interrupted prompt exits as interrupted without signaling",
  async (t) => {
    await setup(t);
    const kill = vi.spyOn(process, "kill");

    await startService({ hosts: [host], registrations: [] });

    assert.equal(kill.mock.calls.length, 0);
    assert.equal(mocks.serve.mock.calls.length, 1);
    assert.equal(process.exitCode, 130);
  },
);

signalTest(
  "offers SIGKILL when the owner outlives SIGTERM, then retries",
  async (t) => {
    const { readline } = await setup(t, "y");
    let running = true;
    mocks.isProcessRunning.mockImplementation(() => running);

    const kill = vi
      .spyOn(process, "kill")
      .mockImplementation((_pid, signal) => {
        if (signal === "SIGKILL") running = false;

        return true;
      });

    vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });

    t.onTestFinished(() => {
      vi.useRealTimers();
    });

    const started = startService({ hosts: [host], registrations: [] });
    // SIGTERM's wait for the process to stop runs out.
    await vi.advanceTimersByTimeAsync(6000);
    await started;

    assert.deepEqual(
      readline.question.mock.calls.map(([prompt]) => prompt),
      [
        "\nSend SIGTERM to this process and retry startup? [y/N] ",
        "\nIt is still running. Force terminate it with SIGKILL? [y/N] ",
      ],
    );

    assert.deepEqual(kill.mock.calls, [
      [owner.pid, "SIGTERM"],
      [owner.pid, "SIGKILL"],
    ]);

    assert.equal(mocks.serve.mock.calls.length, 2);
  },
);
