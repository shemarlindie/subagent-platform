import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { stat } from "node:fs/promises";

import { windowsPowerShell } from "../../src/core/service/platform/service/environment.ts";

export async function assertPrivate(path: string, inherited = false) {
  if (process.platform !== "win32") {
    assert.equal((await stat(path)).mode & 0o777, 0o600);

    return;
  }

  const script = `
$ErrorActionPreference = 'Stop'
$acl = [IO.File]::GetAccessControl($env:PRIVATE_FILE)
$rules = $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])
$user = [Security.Principal.WindowsIdentity]::GetCurrent().User
${inherited ? "$rules[0].IsInherited" : "$acl.AreAccessRulesProtected"} -and $rules.Count -eq 1 -and $rules[0].IdentityReference -eq $user`;

  const result = execFileSync(
    windowsPowerShell,
    ["-NoProfile", "-NonInteractive", "-Command", script],
    {
      env: { ...process.env, PRIVATE_FILE: path },
      encoding: "utf8",
      windowsHide: true,
    },
  );

  assert.equal(result.trim(), "True");
}
