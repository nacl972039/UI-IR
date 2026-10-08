@echo off
setlocal
set "ROOT=%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%ROOT%scripts\research\run-llm-uiir-harness-host.ps1" -ConfigPath "%ROOT%config\llm-uiir-local-smoke.json"
set "EXIT_CODE=%ERRORLEVEL%"
echo.
echo Local RTX 3050 smoke-test results are written under outputs\research-llm-harness-v0.2\local-smoke\
pause
exit /b %EXIT_CODE%
