import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  chmodSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { setting } from "./environment.ts";

// Generated tokens are 43 characters; overrides must be comparably unguessable.
const minimumTokenLength = 32;

/** The file that holds the generated admin token. */
export const adminTokenPath = (data: string) => join(data, "admin-token");

// Windows chmod cannot prevent inherited reads. Create the file with a private
// ACL before writing any secret, then replace even an older, inherited token.
function writeWindowsToken(path: string, token: string) {
  const temporary = path + "." + randomBytes(16).toString("hex");

  const script = `
$ErrorActionPreference = 'Stop'
$user = [Security.Principal.WindowsIdentity]::GetCurrent().User
$acl = [Security.AccessControl.FileSecurity]::new()
$acl.SetAccessRuleProtection($true, $false)
$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($user, 'FullControl', 'Allow'))
[IO.File]::Create($env:TOKEN_FILE, 4096, [IO.FileOptions]::None, $acl).Dispose()`;

  const powershell = join(
    process.env.SystemRoot ?? "C:\\Windows",
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );

  execFileSync(
    powershell,
    ["-NoProfile", "-NonInteractive", "-Command", script],
    {
      env: { ...process.env, TOKEN_FILE: temporary },
      windowsHide: true,
      timeout: 10000,
    },
  );

  try {
    writeFileSync(temporary, token, { flag: "r+" });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

export function adminToken(data: string, env = process.env) {
  const override = setting("TOKEN", env);

  if (override !== undefined) {
    if (override.length < minimumTokenLength) {
      throw new Error(
        `SUBAGENT_PLATFORM_TOKEN must be at least ${minimumTokenLength} characters`,
      );
    }

    return override;
  }

  const path = adminTokenPath(data);
  let token: string | undefined;

  try {
    token = readFileSync(path, "utf8").trim();
  } catch {}

  const value = token || randomBytes(32).toString("base64url");

  if (process.platform === "win32") {
    writeWindowsToken(path, value);
  } else {
    if (!token) writeFileSync(path, value, { mode: 0o600 });
    chmodSync(path, 0o600);
  }

  return value;
}
