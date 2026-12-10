[CmdletBinding()]
param(
  [string]$ConfigPath = "",
  [string]$OutputDirectory = ""
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location -LiteralPath $root

$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCommand) {
  Write-Host "Node.js was not found. Install Node.js 20 or newer, then run this launcher again."
  exit 2
}

$npmCommand = Get-Command npm -ErrorAction SilentlyContinue
if (-not $npmCommand) {
  Write-Host "npm was not found. Install Node.js 20 or newer, then run this launcher again."
  exit 2
}

if (-not $ConfigPath) {
  $ConfigPath = Join-Path $root "config\llm-uiir-hosted.example.json"
}

$scriptPath = Join-Path $PSScriptRoot "run-llm-uiir-harness-hosted.mjs"
$nodeArguments = @($scriptPath, "--config", $ConfigPath)
if ($OutputDirectory) {
  $nodeArguments += @("--output", $OutputDirectory)
}

Write-Host "UI-IR LLM Harness v0.3 - hosted OpenAI-compatible runner"
Write-Host ("Working directory: " + $root)
Write-Host ("Configured file: " + $ConfigPath)
& $nodeCommand.Source @nodeArguments
$exitCode = $LASTEXITCODE
Write-Host ("Runner exit code: " + $exitCode)
exit $exitCode
