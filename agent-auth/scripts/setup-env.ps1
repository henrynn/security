param(
    [string]$Target = ".env"
)

$root = Split-Path -Parent $PSScriptRoot
$source = Join-Path $root ".env.example"
$destination = Join-Path $root $Target

if (Test-Path $destination) {
    Write-Host "$destination already exists."
    exit 0
}

Copy-Item -Path $source -Destination $destination
Write-Host "Created $destination from .env.example"
