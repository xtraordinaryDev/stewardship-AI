#Requires -Version 5.1
<#
.SYNOPSIS
    Builds the Angular frontend and deploys the combined app to Azure Container Apps.

.DESCRIPTION
    Reads config from deploy.env, builds Angular into backend-py/static/,
    then runs `az containerapp up` to build the Docker image and deploy it.
    On success it prints the public HTTPS URL.

.EXAMPLE
    .\deploy.ps1
#>

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

# ── Helpers ──────────────────────────────────────────────────────────────────

function Write-Step([string]$msg) {
    Write-Host "`n=== $msg ===" -ForegroundColor Cyan
}

function Write-Success([string]$msg) {
    Write-Host "✓ $msg" -ForegroundColor Green
}

function Write-Fail([string]$msg) {
    Write-Host "✗ $msg" -ForegroundColor Red
    exit 1
}

function Require-Command([string]$name) {
    if (-not (Get-Command $name -ErrorAction SilentlyContinue)) {
        Write-Fail "'$name' is not installed or not on PATH. Please install it and try again."
    }
}

# ── Load deploy.env ───────────────────────────────────────────────────────────

$envFile = Join-Path $PSScriptRoot "deploy.env"
if (-not (Test-Path $envFile)) {
    Write-Host "deploy.env not found. Copying deploy.env.example → deploy.env" -ForegroundColor Yellow
    Copy-Item "$PSScriptRoot\deploy.env.example" $envFile
    Write-Host ""
    Write-Host "Please open deploy.env, fill in AZURE_TENANT_ID / AZURE_CLIENT_ID / AZURE_CLIENT_SECRET," -ForegroundColor Yellow
    Write-Host "then re-run this script." -ForegroundColor Yellow
    exit 0
}

Write-Step "Loading configuration from deploy.env"
Get-Content $envFile | ForEach-Object {
    $line = $_.Trim()
    if ($line -and -not $line.StartsWith("#")) {
        $parts = $line -split "=", 2
        if ($parts.Count -eq 2 -and $parts[1].Trim() -ne "") {
            [System.Environment]::SetEnvironmentVariable($parts[0].Trim(), $parts[1].Trim(), "Process")
        }
    }
}

$RESOURCE_GROUP  = $env:AZURE_RESOURCE_GROUP
$LOCATION        = $env:AZURE_LOCATION
$APP_NAME        = $env:APP_NAME
$CONNECTION_STR  = $env:AZURE_AI_CONNECTION_STRING
$AGENT_ID        = $env:AZURE_AGENT_ID
$TENANT_ID       = $env:AZURE_TENANT_ID
$CLIENT_ID       = $env:AZURE_CLIENT_ID
$CLIENT_SECRET   = $env:AZURE_CLIENT_SECRET

foreach ($pair in @(
    @("AZURE_RESOURCE_GROUP",      $RESOURCE_GROUP),
    @("AZURE_LOCATION",            $LOCATION),
    @("APP_NAME",                  $APP_NAME),
    @("AZURE_AI_CONNECTION_STRING",$CONNECTION_STR),
    @("AZURE_AGENT_ID",            $AGENT_ID),
    @("AZURE_TENANT_ID",           $TENANT_ID),
    @("AZURE_CLIENT_ID",           $CLIENT_ID),
    @("AZURE_CLIENT_SECRET",       $CLIENT_SECRET)
)) {
    if (-not $pair[1]) {
        Write-Fail "$($pair[0]) is not set in deploy.env"
    }
}
Write-Success "Config loaded"

# ── Prerequisites ─────────────────────────────────────────────────────────────

Write-Step "Checking prerequisites"
Require-Command "az"
Require-Command "node"
Require-Command "npm"
Require-Command "docker"

# Ensure az is logged in
$account = az account show 2>$null | ConvertFrom-Json
if (-not $account) { Write-Fail "Not logged in to Azure. Run 'az login' first." }
Write-Success "Logged in as $($account.user.name)"

# Ensure Container Apps extension
Write-Host "  Ensuring containerapp extension..." -ForegroundColor Gray
az extension add --name containerapp --upgrade --only-show-errors 2>$null
az provider register --namespace Microsoft.App --wait 2>$null | Out-Null
Write-Success "Prerequisites OK"

# ── Build ─────────────────────────────────────────────────────────────────────

Write-Step "Building Angular + copying to backend-py/static/"
Push-Location $PSScriptRoot
node build.js
Pop-Location
Write-Success "Build complete"

# ── Deploy ────────────────────────────────────────────────────────────────────

Write-Step "Deploying to Azure Container Apps"
Write-Host "  Resource group : $RESOURCE_GROUP" -ForegroundColor Gray
Write-Host "  Location       : $LOCATION"        -ForegroundColor Gray
Write-Host "  App name       : $APP_NAME"         -ForegroundColor Gray
Write-Host ""

az containerapp up `
    --name $APP_NAME `
    --resource-group $RESOURCE_GROUP `
    --location $LOCATION `
    --source "$PSScriptRoot\backend-py" `
    --ingress external `
    --target-port 8080 `
    --env-vars `
        "AZURE_AI_CONNECTION_STRING=$CONNECTION_STR" `
        "AZURE_AGENT_ID=$AGENT_ID" `
        "AZURE_TENANT_ID=$TENANT_ID" `
        "AZURE_CLIENT_ID=$CLIENT_ID" `
        "AZURE_CLIENT_SECRET=$CLIENT_SECRET"

if ($LASTEXITCODE -ne 0) {
    Write-Fail "Deployment failed. Check the output above for details."
}

# ── Print URL ─────────────────────────────────────────────────────────────────

Write-Step "Fetching app URL"
$fqdn = az containerapp show `
    --name $APP_NAME `
    --resource-group $RESOURCE_GROUP `
    --query "properties.configuration.ingress.fqdn" `
    --output tsv

Write-Host ""
Write-Host "══════════════════════════════════════════" -ForegroundColor Green
Write-Host "  App is live at: https://$fqdn"            -ForegroundColor Green
Write-Host "══════════════════════════════════════════" -ForegroundColor Green
Write-Host ""
