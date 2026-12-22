import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";

import { windowsPowerShell } from "./environment.ts";

/** Protect the first log and every file created under a new service directory. */
export function ensureDataDirectory(data: string) {
  if (process.platform !== "win32") {
    mkdirSync(data, { recursive: true, mode: 0o700 });

    return;
  }

  // An existing directory may belong to the user and have its own access rules.
  if (statSync(data, { throwIfNoEntry: false })?.isDirectory()) return;
  mkdirSync(dirname(data), { recursive: true });
  setPrivateAccess(data, "directory");
}

/** Create an owner-only file, or restrict an existing one and keep its contents. */
export function ensurePrivateFile(path: string) {
  if (process.platform === "win32") {
    setPrivateAccess(path, "file");

    return;
  }

  if (!existsSync(path)) writeFileSync(path, "", { mode: 0o600 });
  chmodSync(path, 0o600);
}

/** Windows chmod cannot prevent inherited reads, so set the ACL directly. */
function setPrivateAccess(path: string, kind: "file" | "directory") {
  // Print only the exception message. PowerShell's own error quotes the script.
  const script = `
$ErrorActionPreference = 'Stop'
try {
  [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
  $user = [Security.Principal.WindowsIdentity]::GetCurrent().User
  if ($env:PRIVATE_KIND -eq 'directory') {
    $acl = [Security.AccessControl.DirectorySecurity]::new()
    $rule = [Security.AccessControl.FileSystemAccessRule]::new($user, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow')
  } else {
    $acl = [Security.AccessControl.FileSecurity]::new()
    $rule = [Security.AccessControl.FileSystemAccessRule]::new($user, 'FullControl', 'Allow')
  }
  $acl.SetAccessRuleProtection($true, $false)
  $acl.AddAccessRule($rule)
  if ($env:PRIVATE_KIND -eq 'directory') {
    [IO.Directory]::CreateDirectory($env:PRIVATE_PATH, $acl) | Out-Null
  } elseif ([IO.File]::Exists($env:PRIVATE_PATH)) {
    [IO.File]::SetAccessControl($env:PRIVATE_PATH, $acl)
  } else {
    [IO.File]::Create($env:PRIVATE_PATH, 4096, [IO.FileOptions]::None, $acl).Dispose()
  }
} catch {
  $_.Exception.Message
  exit 1
}`;

  try {
    execFileSync(
      windowsPowerShell,
      ["-NoProfile", "-NonInteractive", "-Command", script],
      {
        env: { ...process.env, PRIVATE_PATH: path, PRIVATE_KIND: kind },
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        windowsHide: true,
        timeout: 10000,
      },
    );
  } catch (error) {
    const { stdout, code } = error as { stdout?: string; code?: string };
    const reason = stdout?.trim() || code || "PowerShell failed";

    // The original error holds the whole script, so it isn't kept as the cause.
    // oxlint-disable-next-line preserve-caught-error
    throw new Error(
      `Could not restrict access to ${path}. ${reason} Check that the folder exists and your account can change its permissions.`,
    );
  }
}
