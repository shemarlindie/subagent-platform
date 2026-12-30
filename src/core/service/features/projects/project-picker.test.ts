import { expect, test, vi } from "vitest";

import { wslExecutableEnv } from "../../platform/service/service-process.ts";
import { browseProject } from "./project-picker.ts";

type Execute = NonNullable<Parameters<typeof browseProject>[0]>["execute"];

test("the macOS picker preserves folder-name spaces and handles cancellation", async () => {
  const execute = vi.fn<Execute>().mockResolvedValue({
    stdout: "/repo/ project with spaces /\n",
  });

  expect(await browseProject({ platform: "darwin", execute })).toEqual({
    repository: "/repo/ project with spaces /",
  });

  expect(execute).toHaveBeenCalledExactlyOnceWith(
    "/usr/bin/osascript",
    ["-e", expect.stringMatching(/choose folder.*on error number -128/s)],
    expect.anything(),
  );
});

test("canceling the Windows picker chooses nothing", async () => {
  const execute = vi.fn<Execute>().mockResolvedValue({ stdout: "" });

  expect(await browseProject({ platform: "win32", execute })).toEqual({
    repository: null,
  });
});

test("a service in WSL uses the Windows picker and adds the folder's Linux path", async () => {
  vi.stubEnv(wslExecutableEnv, "/mnt/c/Windows/System32/wsl.exe");

  const execute = vi.fn<Execute>().mockResolvedValue({
    stdout: "C:\\Users\\me\\repo",
  });

  const result = await browseProject({
    platform: "linux",
    wsl: { distro: "Ubuntu", drives: [{ drive: "C:", path: "/mnt/c" }] },
    execute,
  });

  expect(execute.mock.calls[0]?.[0].replaceAll("\\", "/")).toMatch(
    /^\/mnt\/c\/Windows\/System32\/.*powershell\.exe$/,
  );

  expect(result).toEqual({ repository: "/mnt/c/Users/me/repo" });
});

test("unsupported hosts keep manual entry without launching a picker", async () => {
  const execute = vi.fn<Execute>();

  await expect(browseProject({ platform: "linux", execute })).rejects.toThrow(
    /absolute folder path/i,
  );

  expect(execute).not.toHaveBeenCalled();
});

test("overlapping requests fail and an error releases the picker for a retry", async () => {
  const execute = vi
    .fn<Execute>()
    .mockRejectedValueOnce(new Error("osascript failed"))
    .mockResolvedValueOnce({ stdout: "/repo/retry\n" });

  const open = () => browseProject({ platform: "darwin", execute });
  const pending = open();

  await expect(open()).rejects.toThrow(/already open/i);

  await expect(pending).rejects.toThrow(/osascript failed/);

  expect(await open()).toEqual({ repository: "/repo/retry" });
});
