# Bassalt Installer — Windows (PowerShell)
# Run: powershell -ExecutionPolicy Bypass -File install.ps1

$ErrorActionPreference = "Stop"

Write-Host "=== Bassalt Installer ===" -ForegroundColor Cyan
Write-Host ""

# Install directory
$InstallDir = "$env:USERPROFILE\.bassalt"
if (!(Test-Path $InstallDir)) { New-Item -ItemType Directory -Path $InstallDir | Out-Null }

# Check Deno
if (!(Get-Command deno -ErrorAction SilentlyContinue)) {
    Write-Host "Deno not found. Installing Deno..." -ForegroundColor Yellow
    irm https://deno.land/install.ps1 | iex
    $env:PATH = "$env:USERPROFILE\.deno\bin;$env:PATH"
}
Write-Host "Deno: OK" -ForegroundColor Green

# Check SDL2
$SDL2Path = $null
$SearchPaths = @(".\SDL2.dll", "$PSScriptRoot\SDL2.dll", "C:\SDL2\lib\x64\SDL2.dll")
foreach ($p in $SearchPaths) {
    if (Test-Path $p) { $SDL2Path = $p; break }
}

if (!$SDL2Path) {
    Write-Host "SDL2.dll not found." -ForegroundColor Yellow
    Write-Host "Downloading SDL2..." -ForegroundColor Yellow
    $sdlUrl = "https://github.com/libsdl-org/SDL/releases/download/release-2.30.10/SDL2-2.30.10-win32-x64.zip"
    $sdlZip = "$env:TEMP\sdl2.zip"
    Invoke-WebRequest -Uri $sdlUrl -OutFile $sdlZip
    Expand-Archive -Path $sdlZip -DestinationPath "$env:TEMP\sdl2" -Force
    Copy-Item "$env:TEMP\sdl2\SDL2.dll" ".\SDL2.dll"
    Remove-Item $sdlZip -Force
    Remove-Item "$env:TEMP\sdl2" -Recurse -Force
    $SDL2Path = ".\SDL2.dll"
}
Write-Host "SDL2: OK ($SDL2Path)" -ForegroundColor Green

# Build
Write-Host ""
Write-Host "Building Bassalt..." -ForegroundColor Cyan
deno compile --allow-all --unstable-ffi --no-check --output "$InstallDir\bassalt" src/main.ts

# Embed SDL2 data
Write-Host "Embedding SDL2..." -ForegroundColor Cyan
$sdlBytes = [System.IO.File]::ReadAllBytes((Resolve-Path $SDL2Path))
$sdlBase64 = [Convert]::ToBase64String($sdlBytes)
$tsContent = "export const SDL2_BASE64 = `"$sdlBase64`";`nexport const SDL2_EXT = `"dll`";`n"
[System.IO.File]::WriteAllText("src\runtime\sdl2_data.ts", $tsContent)
Write-Host "Embedded $([math]::Round($sdlBytes.Length / 1MB, 1)) MB" -ForegroundColor Green

# Rebuild with embedded SDL2
Write-Host "Rebuilding with embedded SDL2..." -ForegroundColor Cyan
deno compile --allow-all --unstable-ffi --no-check --output "$InstallDir\bassalt" src/main.ts

# Clean up generated file
Remove-Item "src\runtime\sdl2_data.ts" -ErrorAction SilentlyContinue

# Add to PATH
$UserPath = [Environment]::GetEnvironmentVariable("Path", "User")
if ($UserPath -notlike "*$InstallDir*") {
    [Environment]::SetEnvironmentVariable("Path", "$InstallDir;$UserPath", "User")
    $env:PATH = "$InstallDir;$env:PATH"
    Write-Host "Added $InstallDir to PATH" -ForegroundColor Green
}

# Clean up SDL2.dll from repo root
Remove-Item ".\SDL2.dll" -ErrorAction SilentlyContinue

Write-Host ""
Write-Host "=== Bassalt installed! ===" -ForegroundColor Green
Write-Host "Location: $InstallDir\bassalt.exe"
Write-Host ""
Write-Host "Open a new terminal, then run:" -ForegroundColor Yellow
Write-Host "  bassalt --version"
Write-Host "  bassalt run hello.ba"
Write-Host ""

# Test
try {
    & "$InstallDir\bassalt.exe" --version
} catch {
    Write-Host "(restart your terminal to use 'bassalt')" -ForegroundColor Yellow
}
