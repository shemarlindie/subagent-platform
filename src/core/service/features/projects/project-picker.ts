import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { windowsPowerShell } from "../../platform/service/environment.ts";

const execute = promisify(execFile);

const prompt = "Choose a folder to add to Delegated Work";

const script = `try
  set selectedFolder to choose folder with prompt "${prompt}"
  return POSIX path of selectedFolder
on error number -128
  return ""
end try`;

// Windows opens a background process's window behind the app in use. Restoring a
// minimized window still brings it forward, so an invisible owner window does that
// first and the picker opens in front with focus. The owner also adds a taskbar
// button.
const windowsScript = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$picker = New-Object System.Windows.Forms.FolderBrowserDialog
$picker.Description = '${prompt}'
$picker.ShowNewFolderButton = $false
$owner = New-Object System.Windows.Forms.Form -Property @{
  Text = $picker.Description
  FormBorderStyle = 'None'
  Opacity = 0
  WindowState = 'Minimized'
}
try {
  $owner.Show()
  $owner.WindowState = 'Normal'
  if ($picker.ShowDialog($owner) -eq 'OK') {
    [Console]::Write($picker.SelectedPath)
  }
} finally {
  $picker.Dispose()
  $owner.Dispose()
}`;

let pending = false;

/** Runs on the service host. Selection alone never grants repository access. */
export async function browseProject(
  options = { platform: process.platform as string, execute },
) {
  const windows = options.platform === "win32";

  if (!windows && options.platform !== "darwin") {
    throw new Error(
      "Folder browsing is available on macOS and Windows. Enter an absolute folder path instead.",
    );
  }

  if (pending) {
    throw new Error("A folder picker is already open on the service host.");
  }

  pending = true;

  try {
    const { stdout } = await options.execute(
      windows ? windowsPowerShell : "/usr/bin/osascript",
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
    const repository = stdout.replace(/\r?\n$/, "");

    return { repository: repository || null };
  } catch (error) {
    if (!windows) throw error;
    throw new Error(
      "Could not open the Windows folder picker. Enter an absolute folder path instead.",
      { cause: error },
    );
  } finally {
    pending = false;
  }
}
