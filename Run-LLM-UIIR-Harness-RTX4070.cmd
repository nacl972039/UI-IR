@echo off
setlocal
set "ROOT=%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%ROOT%scripts\research\run-llm-uiir-harness-rtx4070.ps1" -ConfigPath "%ROOT%config\llm-uiir-rtx4070.json"
set "EXIT_CODE=%ERRORLEVEL%"
echo.
echo RTX 4070 results are written under outputs\research-llm-harness-v0.2\rtx4070-slots-content-a11y\
pause
exit /b %EXIT_CODE%
