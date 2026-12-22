import { expect, test } from "vitest";

import { parseDriveMounts, withoutWindowsFolders } from "./drive-mounts.ts";

test("PATH keeps Linux folders beside a mounted Windows drive", () => {
  const drives = parseDriveMounts(
    [
      "/dev/sdd / ext4 rw,relatime 0 0",
      "none /mnt/wsl tmpfs rw,relatime 0 0",
      String.raw`C:\134 /mnt/c 9p rw,noatime,aname=drvfs;path=C:\;uid=1000 0 0`,
      String.raw`D:\134 /my\040drives/d 9p rw,noatime,aname=drvfs;path=D:\ 0 0`,
    ].join("\n"),
  );

  expect(drives).toEqual([
    { drive: "C:", path: "/mnt/c" },
    { drive: "D:", path: "/my drives/d" },
  ]);

  expect(
    withoutWindowsFolders(
      "/home/me/.local/bin:/mnt/c/Windows:/my drives/d/bin:/mnt/cache/bin:/usr/bin",
      drives,
    ),
  ).toBe("/home/me/.local/bin:/mnt/cache/bin:/usr/bin");
});
