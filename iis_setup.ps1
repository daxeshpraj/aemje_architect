# IIS Setup Script for Aemje Architect Project
# Run this script as Administrator

Import-Module WebAdministration

$siteName = "Aemje ArchitectApp"
$port = 8080
$rootPath = "c:\Users\daxesh.prajapati\Downloads\Aemje Architect"
$frontendPath = Join-Path $rootPath "frontend\build"
$backendPath = Join-Path $rootPath "backend"
$appPoolName = "Aemje ArchitectPool"

Write-Host "Setting up IIS for Aemje Architect Project..." -ForegroundColor Cyan

# 1. Create App Pool
if (!(Test-Path "IIS:\AppPools\$appPoolName")) {
    Write-Host "Creating App Pool: $appPoolName"
    New-WebAppPool -Name $appPoolName
}
Set-ItemProperty "IIS:\AppPools\$appPoolName" -Name "managedRuntimeVersion" -Value "" # For non-managed apps

# 2. Create Site
if (!(Test-Path "IIS:\Sites\$siteName")) {
    Write-Host "Creating Content Site: $siteName on port $port"
    New-Website -Name $siteName -Port $port -PhysicalPath $frontendPath -ApplicationPool $appPoolName
} else {
    Write-Host "Updating Site: $siteName"
    Set-ItemProperty "IIS:\Sites\$siteName" -Name "physicalPath" -Value $frontendPath
}

# 3. Create API Application
$apiAppPath = "IIS:\Sites\$siteName\api"
if (!(Test-Path $apiAppPath)) {
    Write-Host "Creating API Application at /api"
    New-WebApplication -Site $siteName -Name "api" -PhysicalPath $backendPath -ApplicationPool $appPoolName
} else {
    Write-Host "Updating API Application"
    Set-ItemProperty $apiAppPath -Name "physicalPath" -Value $backendPath
}

# 4. Set Permissions
Write-Host "Setting folder permissions..."
$acl = Get-Acl $rootPath
$permission = "IIS AppPool\$appPoolName","FullControl","Allow"
$accessRule = New-Object System.Security.AccessControl.FileSystemAccessRule $permission
$acl.SetAccessRule($accessRule)
Set-Acl $rootPath $acl

# 5. Create log directory for backend
$logPath = Join-Path $backendPath "logs"
if (!(Test-Path $logPath)) {
    New-Item -ItemType Directory -Path $logPath
}

Write-Host "IIS Setup Complete! Access yours app at http://localhost:$port" -ForegroundColor Green
Write-Host "Note: Ensure HttpPlatformHandler v1.2 is installed." -ForegroundColor Yellow

