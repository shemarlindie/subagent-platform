import { expect, test } from "vitest";

import { toWindowsPath } from "./wsl-paths.ts";

const paths = {
  distro: "Ubuntu",
  drives: [{ drive: "C:", path: "/mnt/c" }],
};

test.for([
  ["/mnt/c/Users/me/a b", "C:\\Users\\me\\a b"],
  ["/mnt/c", "C:\\"],
  ["/mnt/cargo", "\\\\wsl.localhost\\Ubuntu\\mnt\\cargo"],
  ["src/app.ts", "src/app.ts"],
] as const)("%s opens in Windows as %s", ([linux, windows]) => {
  expect(toWindowsPath(paths, linux)).toBe(windows);
});
