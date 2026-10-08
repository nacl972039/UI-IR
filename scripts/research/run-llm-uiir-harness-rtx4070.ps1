[CmdletBinding()]
param(
  [string]$ConfigPath = "",
  [string]$OutputDirectory = "",
  [switch]$SkipBootstrap,
  [switch]$SkipModelPull,
  [switch]$KeepServer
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

$ollamaCommand = Get-Command ollama -ErrorAction SilentlyContinue
if (-not $ollamaCommand) {
  Write-Host "Ollama was not found. Install Ollama on the RTX 4070 device, then run this launcher again."
  exit 2
}

if (-not $ConfigPath) {
  $ConfigPath = Join-Path $root "config\llm-uiir-rtx4070.json"
}

$config = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
$model = [string]$config.model
$endpoint = "http://127.0.0.1:11434"
$env:OLLAMA_HOST = "127.0.0.1:11434"

Write-Host "UI-IR LLM Harness v0.2 - RTX 4070 one-click runner"
Write-Host ("Working directory: " + $root)
Write-Host ("Configured model: " + $model)
Write-Host ("Configured output: " + ($config.outputDirectory))

$nvidiaCommand = Get-Command nvidia-smi -ErrorAction SilentlyContinue
if ($nvidiaCommand) {
  Write-Host "Detected NVIDIA adapter:"
  & $nvidiaCommand.Source --query-gpu=name,driver_version,memory.total --format=csv,noheader
} else {
  Write-Host "Warning: nvidia-smi was not found. The runner will preserve the result as unavailable if Ollama cannot use the RTX 4070."
}

$serverProcess = $null
$startedServer = $false
$exitCode = 2

try {
  if (-not $SkipBootstrap -and -not (Test-Path -LiteralPath (Join-Path $root "node_modules"))) {
    Write-Host "node_modules is missing. Installing locked project dependencies..."
    & $npmCommand.Source install --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) {
      throw "npm install failed with exit code $LASTEXITCODE"
    }
  }

  $serverReady = $false
  try {
    $response = Invoke-WebRequest -Uri "$endpoint/api/tags" -UseBasicParsing -TimeoutSec 3
    $serverReady = $response.StatusCode -eq 200
  } catch {
    $serverReady = $false
  }

  if (-not $serverReady) {
    Write-Host "Ollama API is not reachable. Starting a local Ollama server..."
    $serverProcess = Start-Process -FilePath $ollamaCommand.Source -ArgumentList "serve" -PassThru -WindowStyle Hidden
    $startedServer = $true
    for ($attempt = 0; $attempt -lt 60; $attempt += 1) {
      try {
        $response = Invoke-WebRequest -Uri "$endpoint/api/tags" -UseBasicParsing -TimeoutSec 2
        if ($response.StatusCode -eq 200) {
          $serverReady = $true
          break
        }
      } catch {
      }
      Start-Sleep -Milliseconds 500
    }
  } else {
    Write-Host "Ollama API is already available."
  }

  if (-not $serverReady) {
    throw "Ollama API did not become ready at $endpoint"
  }

  if (-not $SkipModelPull) {
    $modelListed = (& $ollamaCommand.Source list 2>$null | Select-String -SimpleMatch $model)
    if (-not $modelListed) {
      Write-Host ("Model " + $model + " is not installed. Pulling it now...")
      & $ollamaCommand.Source pull $model
      if ($LASTEXITCODE -ne 0) {
        throw "ollama pull failed with exit code $LASTEXITCODE"
      }
    } else {
      Write-Host ("Model " + $model + " is already installed.")
    }
  }

  $scriptPath = Join-Path $PSScriptRoot "run-llm-uiir-harness-rtx4070.mjs"
  $nodeArguments = @($scriptPath, "--config", $ConfigPath)
  if ($OutputDirectory) {
    $nodeArguments += @("--output", $OutputDirectory)
  }

  if (-not $SkipBootstrap) {
    Write-Host "Ensuring Chromium is installed for the Web Workflow..."
    & $npmCommand.Source exec -- playwright install chromium
    if ($LASTEXITCODE -ne 0) {
      throw "Playwright Chromium installation failed with exit code $LASTEXITCODE"
    }
  }

  & $nodeCommand.Source @nodeArguments
  $exitCode = $LASTEXITCODE
} catch {
  Write-Host ("RTX 4070 runner error: " + $_.Exception.Message)
  $exitCode = 2
} finally {
  if ($startedServer -and $serverProcess -and -not $KeepServer) {
    Stop-Process -Id $serverProcess.Id -Force -ErrorAction SilentlyContinue
  }
}

if ($KeepServer) {
  Write-Host "Ollama server remains running because -KeepServer was supplied."
}
Write-Host ("Runner exit code: " + $exitCode)
exit $exitCode
