<#
Runs live checks on a Windows PC over SSH. Codex's sandbox can't start commands
in an SSH session, so this runs the given command in your signed-in desktop
session and prints its output when it finishes. Sign in on the PC with the same
account first.
#>
param([Parameter(Mandatory)][string]$Command)

$ErrorActionPreference = 'Stop'
$name = "subagent-platform-$([guid]::NewGuid())"
$folder = Join-Path $env:TEMP $name
$output = Join-Path $folder 'output.txt'
$exitCode = Join-Path $folder 'exit-code.txt'
$job = Join-Path $folder 'job.ps1'

function Quote([string]$text) { "'" + $text.Replace("'", "''") + "'" }

# The desktop session has its own environment, so pass on what the checks use.
$variables = Get-ChildItem Env: |
  Where-Object { $_.Name -eq 'Path' -or $_.Name -like 'SUBAGENT_PLATFORM_*' } |
  ForEach-Object { "Set-Item -LiteralPath $(Quote "Env:$($_.Name)") $(Quote $_.Value)" }

$redirected = $Command + ' > "' + $output + '" 2>&1'

New-Item -ItemType Directory $folder | Out-Null

try {
  @(
    $variables
    "Set-Location -LiteralPath $(Quote (Get-Location).Path)"
    "cmd /d /c $(Quote $redirected)"
    "Set-Content -LiteralPath $(Quote $exitCode) `$LASTEXITCODE"
  ) | Set-Content -LiteralPath $job -Encoding UTF8

  # Over SSH, USERDOMAIN can name the workgroup, so ask whoami for the account.
  Register-ScheduledTask -TaskName $name `
    -Action (New-ScheduledTaskAction -Execute powershell.exe -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$job`"") `
    -Principal (New-ScheduledTaskPrincipal -UserId (whoami) -LogonType Interactive) `
    -Settings (New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries) | Out-Null

  try {
    Start-ScheduledTask $name

    do { Start-Sleep 1 } while ((Get-ScheduledTask $name).State -in 'Queued', 'Running')
  } finally {
    Stop-ScheduledTask $name
    Unregister-ScheduledTask $name -Confirm:$false
  }

  if (Test-Path $output) { Get-Content -LiteralPath $output -Encoding UTF8 }

  if (-not (Test-Path $exitCode)) {
    throw 'The command did not finish. Check that you are signed in on the PC.'
  }

  $code = [int](Get-Content -LiteralPath $exitCode)
} finally {
  Remove-Item -LiteralPath $folder -Recurse -Force
}

exit $code
