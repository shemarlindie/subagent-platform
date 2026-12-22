import { execFile } from "node:child_process";
import { promisify } from "node:util";

import {
  toLinuxPath,
  type WslPaths,
} from "../../../shared/filesystem/wsl-paths.ts";
import { windowsPowerShell } from "../../platform/service/environment.ts";
import { windowsProgram, wslPaths } from "../../platform/wsl/windows-host.ts";

const execute = promisify(execFile);

const script = `try
  set selectedFolder to choose folder with prompt "Choose a folder to add to Delegated Work"
  return POSIX path of selectedFolder
on error number -128
  return ""
end try`;

const windowsScript = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$picker = New-Object System.Windows.Forms.FolderBrowserDialog
$picker.Description = 'Choose a folder to add to Delegated Work'
$picker.ShowNewFolderButton = $false
try {
  if ($picker.ShowDialog() -eq 'OK') {
    [Console]::Write($picker.SelectedPath)
  }
} finally { $picker.Dispose() }`;

let pending = false;

type PickerOptions = {
  platform: string;
  execute: typeof execute;
  /** Set when the service runs in WSL, where the picker is Windows' own. */
  wsl?: WslPaths;
};

/** Runs on the service host. Selection alone never grants repository access. */
export async function browseProject(
  options: PickerOptions = {
    platform: process.platform,
    execute,
    wsl: wslPaths(),
  },
) {
  const { wsl } = options;
  const windows = options.platform === "win32" || wsl !== undefined;

  const powerShell = wsl
    ? windowsProgram("WindowsPowerShell/v1.0/powershell.exe")
    : windowsPowerShell;

  if (!windows && options.platform !== "darwin") {
    throw new Error(
      "Folder browsing is available on macOS and Windows. Enter an absolute folder path instead.",
    );
  }

  if (pending) {
    throw new Error("A folder picker is already open on the service host.");
  }

  pending = true;
  let selected: string;

  try {
    const { stdout } = await options.execute(
      windows ? powerShell : "/usr/bin/osascript",
      windows
        ? ["-NoProfile", "-NonInteractive", "-STA", "-Command", windowsScript]
        : ["-e", script],
      {
        timeout: 120000,
        windowsHide: true,
        maxBuffer: 16384,
      },
    );

    // osascript appends one line ending; preserve spaces in directory names.
    selected = stdout.replace(/\r?\n$/, "");
  } catch (error) {
    if (!windows) throw error;
    throw new Error(
      "Could not open the Windows folder picker. Enter an absolute folder path instead.",
      { cause: error },
    );
  } finally {
    pending = false;
  }

  if (!selected) return { repository: null };

  return { repository: wsl ? toLinuxPath(wsl, selected) : selected };
}
