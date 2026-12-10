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

$scriptPath = Join-Path $PSScriptRoot "run-llm-uiir-harness-rtx4070.mjs"
$nodeArguments = @($scriptPath)
if ($ConfigPath) {
  $nodeArguments += @("--config", $ConfigPath)
}
if ($OutputDirectory) {
  $nodeArguments += @("--output", $OutputDirectory)
}

Write-Host "UI-IR LLM Harness v0.2 - local or remote host runner"
Write-Host ("Working directory: " + $root)
& $nodeCommand.Source @nodeArguments
$exitCode = $LASTEXITCODE
Write-Host ("Runner exit code: " + $exitCode)
exit $exitCode
