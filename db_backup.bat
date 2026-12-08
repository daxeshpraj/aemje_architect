@echo off
:: Aemje Architect DB Backup Script
:: Please configure these variables for your environment
:: Set PGPASSWORD in the environment before running this script.

if not defined PGPASSWORD (
    echo ERROR: Set PGPASSWORD in the environment before running this script.
    exit /b 1
)

set BACKUP_DIR=\\192.168.1.50\NAS_Share\DB_Backups
set DB_NAME=aemje_architect_db
set DB_USER=postgres
set PG_DUMP_PATH="C:\Program Files\PostgreSQL\16\bin\pg_dump.exe"

:: Format date for filename safely using PowerShell
for /f %%i in ('powershell -Command "Get-Date -format 'yyyyMMdd_HHmmss'"') do set DATE_STAMP=%%i

if not exist "%BACKUP_DIR%" (
    echo Backup directory does not exist or cannot be reached: %BACKUP_DIR%
    exit /b 1
)

echo Starting backup of %DB_NAME% to %BACKUP_DIR%\%DB_NAME%_%DATE_STAMP%.backup...
%PG_DUMP_PATH% -U %DB_USER% -h localhost -d %DB_NAME% -F c -f "%BACKUP_DIR%\%DB_NAME%_%DATE_STAMP%.backup"

if %ERRORLEVEL% equ 0 (
    echo Backup completed successfully.
    :: Optional: Delete backups older than 30 days
    :: forfiles /p "%BACKUP_DIR%" /s /m *.backup /d -30 /c "cmd /c del @path"
) else (
    echo Backup failed!
)
