@echo off
rem Doble clic: ejecución semanal del radar en este PC (sustituye al workflow de GitHub Actions).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0radar.ps1" semanal
pause
