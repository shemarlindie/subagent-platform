import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

/** Compile a real command for tests that replace an executable or launch it without a shell. */
export async function windowsCommand(path: string, body: string) {
  const compiler = join(
    process.env.SystemRoot ?? "C:\\Windows",
    "Microsoft.NET/Framework64/v4.0.30319/csc.exe",
  );

  await mkdir(dirname(path), { recursive: true });
  const source = path + ".cs";

  await writeFile(
    source,
    `using System;
using System.IO;
using System.Diagnostics;
class Fixture {
  static void Main(string[] args) {
    ${body}
  }
}`,
  );

  execFileSync(compiler, ["/nologo", "/target:exe", "/out:" + path, source], {
    windowsHide: true,
  });

  return path;
}
