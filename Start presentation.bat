@echo off
rem Double-click to present: starts a small local web server (PowerShell, nothing to install)
rem and opens the deck full screen. Keep the black window open while presenting; close it to stop.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve.ps1"
if errorlevel 1 pause
