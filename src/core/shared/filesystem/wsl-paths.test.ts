import { expect, test } from "vitest";

import { toLinuxPath, toWindowsPath } from "./wsl-paths.ts";

const paths = {
  distro: "Ubuntu",
  drives: [{ drive: "C:", path: "/mnt/c" }],
};

test.for([
  ["C:\\Users\\me\\a b", "/mnt/c/Users/me/a b"],
  ["c:/Users/me", "/mnt/c/Users/me"],
  ["C:\\", "/mnt/c/"],
  ["\\\\?\\C:\\repo", "/mnt/c/repo"],
  ["\\\\wsl.localhost\\ubuntu\\home\\me", "/home/me"],
  ["\\\\wsl$\\Ubuntu", "/"],
  ["\\\\?\\UNC\\wsl.localhost\\Ubuntu\\home", "/home"],
  ["/home/me/repo", "/home/me/repo"],
  ["//home/me", "//home/me"],
  ["src/app.ts", "src/app.ts"],
] as const)("%s reaches Linux as %s", ([windows, linux]) => {
  expect(toLinuxPath(paths, windows)).toBe(linux);
});

test.for([
  "D:\\repo",
  "\\\\server\\share\\repo",
  "\\\\wsl.localhost\\Debian\\home",
  "\\\\wsl.localhost.example\\Ubuntu\\home",
  "\\\\?\\UNC\\server\\share",
])("%s is refused instead of guessed", (path) => {
  expect(() => toLinuxPath(paths, path)).toThrow("can't be reached");
});

test.for([
  ["/mnt/c/Users/me/a b", "C:\\Users\\me\\a b"],
  ["/mnt/c", "C:\\"],
  ["/mnt/cargo", "\\\\wsl.localhost\\Ubuntu\\mnt\\cargo"],
  ["/home/me/repo", "\\\\wsl.localhost\\Ubuntu\\home\\me\\repo"],
  ["src/app.ts", "src/app.ts"],
] as const)("%s opens in Windows as %s", ([linux, windows]) => {
  expect(toWindowsPath(paths, linux)).toBe(windows);
  expect(toWindowsPath(undefined, linux)).toBe(linux);
});
