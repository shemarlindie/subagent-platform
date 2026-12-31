import { expect, test } from "vitest";

import {
  linuxArguments,
  linuxDirectoryHint,
  toLinuxPath,
} from "./incoming-paths.ts";

const paths = { distro: "Ubuntu", drives: [{ drive: "C:", path: "/mnt/c" }] };

test.for([
  ["C:\\Users\\me\\a b", "/mnt/c/Users/me/a b"],
  ["c:/Users/me", "/mnt/c/Users/me"],
  ["C:\\", "/mnt/c/"],
  ["C:\\..\\dev\\repo", "/mnt/c/dev/repo"],
  ["\\\\?\\C:\\repo", "/mnt/c/repo"],
  ["\\\\wsl.localhost\\ubuntu\\home\\me", "/home/me"],
  ["\\\\wsl$\\Ubuntu", "/"],
  ["\\\\?\\UNC\\wsl.localhost\\Ubuntu\\home", "/home"],
  ["/home/me/repo", "/home/me/repo"],
  ["//home/me", "//home/me"],
] as const)("%s reaches Linux as %s", ([windows, linux]) => {
  expect(toLinuxPath(paths, windows)).toBe(linux);
});

test.for([
  "D:\\repo",
  "C:",
  "\\\\server\\share\\repo",
  "\\\\wsl.localhost\\Debian\\home",
  "\\\\wsl.localhost.example\\Ubuntu\\home",
])("%s is refused instead of guessed", (path) => {
  expect(() => toLinuxPath(paths, path)).toThrow("can't be reached");
});

test.for([
  ["file:///C:/Users/me/a%20b", "file:///mnt/c/Users/me/a%20b"],
  ["file:///c%3A/repo", "file:///mnt/c/repo"],
  ["file://wsl.localhost/Ubuntu/home/me", "file:///home/me"],
  ["file:///home/me/repo", "file:///home/me/repo"],
  ["file://server/share/repo", undefined],
] as const)("the directory hint %s becomes %s", ([hint, linux]) => {
  expect(linuxDirectoryHint(paths, hint)).toBe(linux);
});

test("only arguments that name real files are converted", () => {
  const label = { source: "inline", path: "C:\\label.ts", text: "C:\\text" };

  expect(
    linuxArguments(paths, {
      description: "Look at C:\\repo",
      repository: "C:\\repo",
      project: "C:\\repo",
      host_directory: "file:///C:/repo",
      attachments: [
        label,
        { source: "file", path: "C:\\repo\\a.ts" },
        { source: "diff", paths: ["C:\\repo\\a.ts", "src\\b.ts", "src/c.ts"] },
        { source: "diff" },
      ],
    }),
  ).toEqual({
    description: "Look at C:\\repo",
    repository: "/mnt/c/repo",
    project: "/mnt/c/repo",
    host_directory: "file:///mnt/c/repo",
    attachments: [
      label,
      { source: "file", path: "/mnt/c/repo/a.ts" },
      { source: "diff", paths: ["/mnt/c/repo/a.ts", "src/b.ts", "src/c.ts"] },
      { source: "diff" },
    ],
  });
});
