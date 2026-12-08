# Aemje Architect - Daily Database Backup
# Creates a custom-format pg_dump in the project backup folder.
# Optional: copy to NAS. Keeps the newest $KeepCount local backups.

$ErrorActionPreference = "Stop"

$ProjectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$BackupDir = Join-Path $ProjectRoot "backup"
$LogDir = Join-Path $ProjectRoot "backend\logs"
$LogFile = Join-Path $LogDir "db_backup.log"
$EnvFile = Join-Path $ProjectRoot "backend\.env"
$KeepCount = 30

# NAS copy OFF — existing NAS job already writes to
# \\192.168.0.250\serverbackup\AemjeProjectBackup\Database
# Leave empty so this script stays local-only (avoid duplicate NAS dumps).
$NasPath = ""

$PgDumpCandidates = @(
  "C:\Program Files\PostgreSQL\18\bin\pg_dump.exe",
  "C:\Program Files\PostgreSQL\17\bin\pg_dump.exe",
  "C:\Program Files\PostgreSQL\16\bin\pg_dump.exe"
)

function Write-Log([string]$Message) {
  $line = "{0} {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $Message
  Add-Content -Path $LogFile -Value $line
  Write-Host $line
}

if (!(Test-Path $BackupDir)) { New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null }
if (!(Test-Path $LogDir)) { New-Item -ItemType Directory -Force -Path $LogDir | Out-Null }

$PgDumpPath = $PgDumpCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $PgDumpPath) {
  $fromPath = Get-Command pg_dump -ErrorAction SilentlyContinue
  if ($fromPath) { $PgDumpPath = $fromPath.Source }
}
if (-not $PgDumpPath) {
  Write-Log "ERROR: pg_dump.exe not found"
  exit 1
}

# Defaults (overridden by backend/.env DATABASE_URL when present)
$DbUser = "postgres"
$DbHost = "localhost"
$DbPort = "5432"
$DbName = "aemje_architect_db"
$DbPassword = $env:PGPASSWORD

if (Test-Path $EnvFile) {
  $envLine = Get-Content $EnvFile | Where-Object { $_ -match '^\s*DATABASE_URL\s*=' } | Select-Object -First 1
  if ($envLine) {
    $url = ($envLine -replace '^\s*DATABASE_URL\s*=\s*', '').Trim().Trim('"').Trim("'")
    if ($url -match 'postgresql(?:\+asyncpg)?://([^:]+):([^@]+)@([^:/]+)(?::(\d+))?/([^?\s]+)') {
      $DbUser = [uri]::UnescapeDataString($Matches[1])
      $DbPassword = [uri]::UnescapeDataString($Matches[2])
      $DbHost = $Matches[3]
      if ($Matches[4]) { $DbPort = $Matches[4] }
      $DbName = $Matches[5]
    }
  }
}

if ([string]::IsNullOrWhiteSpace($DbPassword)) {
  Write-Log "ERROR: Database password not found in backend/.env or PGPASSWORD"
  exit 1
}

$stamp = Get-Date -Format "yyyyMMdd_HHmmss"
$filename = "aemje_architect_db_$stamp.backup"
$outFile = Join-Path $BackupDir $filename

Write-Log "Starting backup -> $outFile"
$env:PGPASSWORD = $DbPassword

& $PgDumpPath -U $DbUser -h $DbHost -p $DbPort -d $DbName -F c -f $outFile
if ($LASTEXITCODE -ne 0 -or !(Test-Path $outFile)) {
  Write-Log "ERROR: pg_dump failed with exit code $LASTEXITCODE"
  exit 1
}

$sizeKb = [math]::Round((Get-Item $outFile).Length / 1KB, 1)
Write-Log "SUCCESS: $filename ($sizeKb KB)"

# Optional NAS copy
if ($NasPath -and $NasPath.Trim().Length -gt 0) {
  try {
    if (!(Test-Path $NasPath)) {
      New-Item -ItemType Directory -Force -Path $NasPath | Out-Null
    }
    Copy-Item -Path $outFile -Destination (Join-Path $NasPath $filename) -Force
    Write-Log "Copied to NAS: $NasPath\$filename"
  } catch {
    Write-Log "WARN: NAS copy failed: $($_.Exception.Message)"
  }
}

# Retention: keep newest $KeepCount backups locally
$localBackups = Get-ChildItem -Path $BackupDir -Filter "aemje_architect_db_*.backup" |
  Sort-Object LastWriteTime -Descending
if ($localBackups.Count -gt $KeepCount) {
  $toDelete = $localBackups | Select-Object -Skip $KeepCount
  foreach ($file in $toDelete) {
    Remove-Item $file.FullName -Force
    Write-Log "Deleted old backup: $($file.Name)"
  }
}

Write-Log "Backup job finished"
exit 0
