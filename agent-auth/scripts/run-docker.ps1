param(
    [string]$ImageName = "agent-auth-poc",
    [string]$ContainerName = "agent-auth-poc",
    [int]$Port = 3000
)

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

if (-not (Test-Path ".env")) {
    Copy-Item ".env.example" ".env"
    Write-Host "Created .env from template. Please update it before using Docker."
}

docker rm -f $ContainerName 2>$null | Out-Null
docker build -t $ImageName .
docker run --name $ContainerName --env-file .env -p "${Port}:3000" -v "${root}\\data:/app/data" $ImageName
