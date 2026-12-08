#Requires -RunAsAdministrator
# Registers a daily Windows Task Scheduler job for Aemje DB backup at 02:00 AM.

$ErrorActionPreference = "Stop"

$ProjectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$ScriptPath = Join-Path $ProjectRoot "daily_db_backup.ps1"
$TaskName = "AemjeArchitectDailyDbBackup"

if (!(Test-Path $ScriptPath)) {
  throw "Missing backup script: $ScriptPath"
}

$action = New-ScheduledTaskAction `
  -Execute "PowerShell.exe" `
  -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$ScriptPath`""

$trigger = New-ScheduledTaskTrigger -Daily -At 2:00AM
$principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable

Register-ScheduledTask `
  -TaskName $TaskName `
  -Action $action `
  -Trigger $trigger `
  -Principal $principal `
  -Settings $settings `
  -Force | Out-Null

Write-Host "Scheduled task '$TaskName' registered to run daily at 02:00 AM." -ForegroundColor Green
Write-Host "Script: $ScriptPath"
Write-Host "To test now: Start-ScheduledTask -TaskName '$TaskName'"
