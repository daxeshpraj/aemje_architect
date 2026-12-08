#Requires -RunAsAdministrator
# IIS setup for Aemje Architect at E:\Aemje_Architect_Project
# Port 8090 (matches prior deployment)

$ErrorActionPreference = "Stop"

$siteName = "Aemje ArchitectApp"
$appPoolName = "Aemje ArchitectPool"
$port = 8090
$rootPath = "E:\Aemje_Architect_Project"
$frontendBuild = Join-Path $rootPath "Frontend\build"
$backendPath = Join-Path $rootPath "backend"
$logPath = Join-Path $backendPath "logs"

Write-Host "=== Enabling IIS features ===" -ForegroundColor Cyan
$features = @(
  "IIS-WebServerRole",
  "IIS-WebServer",
  "IIS-CommonHttpFeatures",
  "IIS-StaticContent",
  "IIS-DefaultDocument",
  "IIS-HttpErrors",
  "IIS-ApplicationDevelopment",
  "IIS-HealthAndDiagnostics",
  "IIS-HttpLogging",
  "IIS-Security",
  "IIS-RequestFiltering",
  "IIS-Performance",
  "IIS-HttpCompressionStatic",
  "IIS-WebServerManagementTools",
  "IIS-ManagementConsole"
)
foreach ($f in $features) {
  $state = (Get-WindowsOptionalFeature -Online -FeatureName $f -ErrorAction SilentlyContinue).State
  if ($state -ne "Enabled") {
    Write-Host "Enabling $f..."
    Enable-WindowsOptionalFeature -Online -FeatureName $f -All -NoRestart | Out-Null
  } else {
    Write-Host "$f already enabled"
  }
}

# URL Rewrite is often needed; install via IIS extension if missing - skip hard fail
Write-Host "=== HttpPlatformHandler ===" -ForegroundColor Cyan
$hppDll = "${env:ProgramFiles}\IIS\HttpPlatformHandler\httpPlatformHandler.dll"
if (-not (Test-Path $hppDll)) {
  $msi = Join-Path $env:TEMP "HttpPlatformHandler_amd64.msi"
  $url = "https://download.microsoft.com/download/4/9/C/49CD28DB-4AA6-4A51-9437-AA001221F606/httpPlatformHandler_amd64.msi"
  # Alternate CDN used by many IIS installs
  $urls = @(
    "https://download.microsoft.com/download/8/2/5/8257C0BB-5F14-4E26-8B6D-5B4C2F2B6E3A/httpPlatformHandler_amd64.msi",
    "https://download.microsoft.com/download/4/9/C/49CD28DB-4AA6-4A51-9437-AA001221F606/httpPlatformHandler_amd64.msi"
  )
  $downloaded = $false
  foreach ($u in $urls) {
    try {
      Write-Host "Downloading HttpPlatformHandler from $u"
      Invoke-WebRequest -Uri $u -OutFile $msi -UseBasicParsing -TimeoutSec 60
      if ((Test-Path $msi) -and ((Get-Item $msi).Length -gt 10000)) {
        $downloaded = $true
        break
      }
    } catch {
      Write-Host "Download failed: $($_.Exception.Message)"
    }
  }
  if (-not $downloaded) {
    Write-Host "WARNING: Could not download HttpPlatformHandler MSI. Install manually from https://www.iis.net/downloads/microsoft/httpplatformhandler" -ForegroundColor Yellow
  } else {
    Write-Host "Installing HttpPlatformHandler..."
    Start-Process msiexec.exe -ArgumentList "/i `"$msi`" /qn /norestart" -Wait -NoNewWindow
  }
} else {
  Write-Host "HttpPlatformHandler already installed"
}

Import-Module WebAdministration

if (-not (Test-Path $frontendBuild)) {
  throw "Frontend build missing at $frontendBuild. Run npm run build first."
}
if (-not (Test-Path $logPath)) {
  New-Item -ItemType Directory -Path $logPath | Out-Null
}

Write-Host "=== App Pool ===" -ForegroundColor Cyan
if (-not (Test-Path "IIS:\AppPools\$appPoolName")) {
  New-WebAppPool -Name $appPoolName | Out-Null
}
# No managed runtime (Python/HttpPlatform)
Set-ItemProperty "IIS:\AppPools\$appPoolName" -Name managedRuntimeVersion -Value ""
Set-ItemProperty "IIS:\AppPools\$appPoolName" -Name startMode -Value "AlwaysRunning"

Write-Host "=== Website ===" -ForegroundColor Cyan
# Physical path = project root so web.config rewrite + httpPlatform work
if (-not (Test-Path "IIS:\Sites\$siteName")) {
  New-Website -Name $siteName -Port $port -PhysicalPath $rootPath -ApplicationPool $appPoolName | Out-Null
} else {
  Set-ItemProperty "IIS:\Sites\$siteName" -Name physicalPath -Value $rootPath
  Set-ItemProperty "IIS:\Sites\$siteName" -Name applicationPool -Value $appPoolName
  # Ensure binding
  $bindings = Get-WebBinding -Name $siteName
  $hasPort = $false
  foreach ($b in $bindings) {
    if ($b.bindingInformation -like "*:${port}:*") { $hasPort = $true }
  }
  if (-not $hasPort) {
    New-WebBinding -Name $siteName -Protocol http -Port $port -IPAddress "*"
  }
}

# Ensure site started
Start-Website -Name $siteName -ErrorAction SilentlyContinue

Write-Host "=== Permissions ===" -ForegroundColor Cyan
icacls $rootPath /grant "IIS AppPool\${appPoolName}:(OI)(CI)M" /T /C | Out-Null
icacls $logPath /grant "IIS AppPool\${appPoolName}:(OI)(CI)F" /T /C | Out-Null
icacls (Join-Path $backendPath "uploads") /grant "IIS AppPool\${appPoolName}:(OI)(CI)M" /T /C /Q 2>$null

# Soften PATH note for python venv
$py = Join-Path $backendPath "venv\Scripts\python.exe"
if (-not (Test-Path $py)) {
  Write-Host "WARNING: Missing $py" -ForegroundColor Yellow
}

Write-Host ""
Write-Host "IIS setup complete." -ForegroundColor Green
Write-Host "Open: http://localhost:$port" -ForegroundColor Green
Write-Host "API docs: http://localhost:$port/docs (or /api/docs depending on mount)" -ForegroundColor Green
