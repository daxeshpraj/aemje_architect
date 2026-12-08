# Aemje Architect - Daily NAS Backup Script
# Run this script daily using Windows Task Scheduler

# --- 1. NAS Configuration ---
# Replace with your actual NAS IP/Hostname and Shared Folder path
$NasPath = "\\192.168.0.250\serverbackup\AemjeProjectBackup"

# If your NAS requires credentials to connect, uncomment and fill these out:
# $NasUser = "nas_username"
# $NasPass = "nas_password"
# net use $NasPath /user:$NasUser $NasPass

# --- 2. Database Configuration ---
$DbName = "aemje_architect_db"
$DbUser = "postgres"
if (-not $env:PGPASSWORD) {
    Write-Host "ERROR: Set PGPASSWORD in the environment before running this script." -ForegroundColor Red
    exit 1
}
$PgDumpPath = "C:\Program Files\PostgreSQL\18\bin\pg_dump.exe"

# --- 3. File Configuration ---
$UploadsDir = "C:\inetpub\Aemje Project\backend\uploads"

# ----------------------------------------------------

$DateStamp = Get-Date -Format "yyyyMMdd_HHmmss"
$DbBackupFile = "$NasPath\Database\${DbName}_$DateStamp.backup"

# Ensure NAS backup directories exist
if (!(Test-Path "$NasPath\Database")) { New-Item -ItemType Directory -Force -Path "$NasPath\Database" | Out-Null }
if (!(Test-Path "$NasPath\Uploads")) { New-Item -ItemType Directory -Force -Path "$NasPath\Uploads" | Out-Null }

Write-Host "Starting Aemje Architect Backup..." -ForegroundColor Cyan

# 1. Backup PostgreSQL Database
Write-Host "Backing up database..."
& $PgDumpPath -U $DbUser -h localhost -d $DbName -F c -f $DbBackupFile
if ($LASTEXITCODE -eq 0) {
    Write-Host "Database backup successful: $DbBackupFile" -ForegroundColor Green
}
else {
    Write-Host "Database backup failed!" -ForegroundColor Red
}

# 2. Backup Uploaded Files using Robocopy (mirrors changes only)
Write-Host "Backing up uploaded files..."
# /MIR = Mirror a directory tree (equivalent to /E plus /PURGE)
# /FFT = Assume FAT File Times (2-second precision, good for network drives)
# /R:1 /W:1 = 1 retry, 1 second wait
$RobocopyArgs = @("$UploadsDir", "$NasPath\Uploads", "/MIR", "/FFT", "/R:1", "/W:1", "/NDL", "/NFL")
& robocopy $RobocopyArgs
if ($LASTEXITCODE -lt 8) {
    # Robocopy exit codes < 8 mean success (0 = no change, 1 = files copied, 2 = extra files deleted, etc.)
    Write-Host "Uploads backup successful." -ForegroundColor Green
}
else {
    Write-Host "Uploads backup encountered errors." -ForegroundColor Red
}

# 3. Clean up old database backups (Retain last 7 days)
Write-Host "Cleaning up database backups older than 7 days..."
$DaysToKeep = 7
$CutoffDate = (Get-Date).AddDays(-$DaysToKeep)
Get-ChildItem -Path "$NasPath\Database" -Filter "*.backup" | Where-Object { $_.LastWriteTime -lt $CutoffDate } | Remove-Item -Force
Write-Host "Cleanup complete."

Write-Host "Backup process completed."
