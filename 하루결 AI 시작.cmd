@echo off
setlocal
powershell.exe -NoLogo -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0src\start-ai.ps1"
set "diaryExit=%errorlevel%"
if not "%diaryExit%"=="0" pause
exit /b %diaryExit%
