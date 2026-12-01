<#
  Updates the portable Windows app (the TaskProgress-win-x64 folder) with the new app.asar.
  Usage (PowerShell, from this folder):
      .\Update-TaskProgress.ps1 -Target "D:\...\TaskProgress-win-x64"
  Your tasks, notes and settings are NOT touched: they live in %APPDATA%\Task Progress.
  The old app.asar is kept next to the new one as app.asar.bak-<date>, so you can go back.
#>
param([string]$Target = "")
$ErrorActionPreference = "Stop"
if (-not $Target) { $Target = Read-Host "Path of the TaskProgress-win-x64 folder (the one with 'Task Progress.exe')" }
$Target = $Target.Trim('"').TrimEnd('\')
$exe = Join-Path $Target "Task Progress.exe"
$asar = Join-Path $Target "resources\app.asar"
$new = Join-Path $PSScriptRoot "app.asar"
if (-not (Test-Path $exe))  { throw "Cannot find 'Task Progress.exe' in $Target" }
if (-not (Test-Path $asar)) { throw "Cannot find resources\app.asar in $Target" }
if (-not (Test-Path $new))  { throw "app.asar must sit next to this script" }
$running = Get-Process -Name "Task Progress" -ErrorAction SilentlyContinue
if ($running) {
  $a = Read-Host "Task Progress is running. Close it now? (y/n)"
  if ($a -ne "y") { throw "Close Task Progress and run the script again." }
  $running | Stop-Process -Force; Start-Sleep -Seconds 2
}
$stamp = Get-Date -Format "yyyyMMdd-HHmm"
Copy-Item $asar "$asar.bak-$stamp"
Copy-Item $new $asar -Force
Write-Host "Done. Old version kept as app.asar.bak-$stamp"
Write-Host "Start 'Task Progress.exe' again. To go back: delete app.asar and rename the .bak file to app.asar."
