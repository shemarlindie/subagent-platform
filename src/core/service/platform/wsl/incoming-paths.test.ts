import { expect, test } from "vitest";

import { linuxArguments, linuxDirectoryHint } from "./incoming-paths.ts";

const paths = { distro: "Ubuntu", drives: [{ drive: "C:", path: "/mnt/c" }] };

test.for([
  ["file:///C:/Users/me/a%20b", "file:///mnt/c/Users/me/a%20b"],
  ["file:///c%3A/repo", "file:///mnt/c/repo"],
  ["file://wsl.localhost/Ubuntu/home/me", "file:///home/me"],
  ["file://wsl%24/Ubuntu/home/me", "file:///home/me"],
  ["file:///home/me/repo", "file:///home/me/repo"],
  ["file://server/share/repo", undefined],
  ["file:///D:/repo", undefined],
  ["https://example.com/repo", undefined],
  ["C:\\repo", undefined],
] as const)("the directory hint %s becomes %s", ([hint, linux]) => {
  expect(linuxDirectoryHint(paths, hint)).toBe(linux);
});

test("only arguments that name real files are converted", () => {
  const label = { source: "inline", path: "C:\\label.ts", text: "C:\\text" };

  expect(
    linuxArguments(paths, {
      description: "Look at C:\\repo",
      repository: "C:\\repo",
      host_directory: "file:///C:/repo",
      attachments: [
        label,
        { source: "file", path: "C:\\repo\\a.ts" },
        { source: "diff", paths: ["C:\\repo\\a.ts", "src/b.ts"] },
        { source: "diff" },
      ],
    }),
  ).toEqual({
    description: "Look at C:\\repo",
    repository: "/mnt/c/repo",
    host_directory: "file:///mnt/c/repo",
    attachments: [
      label,
      { source: "file", path: "/mnt/c/repo/a.ts" },
      { source: "diff", paths: ["/mnt/c/repo/a.ts", "src/b.ts"] },
      { source: "diff" },
    ],
  });
});
