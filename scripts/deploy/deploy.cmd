@echo off
REM ============================================================
REM  ASEF-T3 one-click deploy entry.
REM  ASCII ONLY by design (GBK/cmd.exe encoding lesson, see
REM  docs/07-Deployment-Guide.md section "Troubleshooting").
REM  Usage: deploy.cmd [-Junctions] [-Tests] [-SkipServer]
REM ============================================================
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy.ps1" %*
set EXITCODE=%ERRORLEVEL%
echo.
echo Deploy finished. Exit code: %EXITCODE%
pause
exit /b %EXITCODE%
