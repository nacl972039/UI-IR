@echo off
setlocal
set "ROOT=%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%ROOT%scripts\research\run-llm-uiir-harness-hosted.ps1" -ConfigPath "%ROOT%config\llm-uiir-hosted-smoke.example.json"
set "EXIT_CODE=%ERRORLEVEL%"
echo.
echo Hosted smoke results are written under the v0.3 hosted output root.
exit /b %EXIT_CODE%
