$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

if (-not (Test-Path ".env")) {
    Copy-Item ".env.example" ".env"
    Write-Host "Created .env from template. Please update MICROSOFT_CLIENT_ID before continuing."
}

node src/server.mjs
