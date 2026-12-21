import { execFileSync } from "node:child_process";
import { chmod } from "node:fs/promises";

import { onTestFinished } from "vitest";

/** Block directory listing on a disposable fixture and restore it before teardown. */
export async function blockDirectory(path: string) {
  if (process.platform !== "win32") {
    await chmod(path, 0o000);
    onTestFinished(() => chmod(path, 0o700));

    return;
  }

  const sid = execFileSync("whoami.exe", ["/user", "/fo", "csv", "/nh"], {
    encoding: "utf8",
    windowsHide: true,
  }).match(/S-1-[\d-]+/)?.[0];

  if (!sid) throw new Error("Missing user SID");

  execFileSync("icacls.exe", [path, "/deny", `*${sid}:(RD)`], {
    windowsHide: true,
  });

  onTestFinished(() => {
    execFileSync("icacls.exe", [path, "/remove:d", "*" + sid], {
      windowsHide: true,
    });
  });
}
