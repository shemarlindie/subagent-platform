import { execFileSync } from "node:child_process";
import { mkdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

/** Protect the first log and every file created under a new service directory. */
export function ensureDataDirectory(data: string) {
  if (process.platform !== "win32") {
    mkdirSync(data, { recursive: true, mode: 0o700 });

    return;
  }

  // An existing directory may belong to the user and have its own access rules.
  if (statSync(data, { throwIfNoEntry: false })?.isDirectory()) return;
  mkdirSync(dirname(data), { recursive: true });
  createPrivateWindowsEntry(data, "directory");
}

/** Windows chmod cannot prevent inherited reads. Apply the ACL at creation. */
export function createPrivateWindowsEntry(
  path: string,
  kind: "file" | "directory",
) {
  const script = `
$ErrorActionPreference = 'Stop'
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
} else {
  [IO.File]::Create($env:PRIVATE_PATH, 4096, [IO.FileOptions]::None, $acl).Dispose()
}`;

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
      env: { ...process.env, PRIVATE_PATH: path, PRIVATE_KIND: kind },
      windowsHide: true,
      timeout: 10000,
    },
  );
}
