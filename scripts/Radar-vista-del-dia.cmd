@echo off
rem Doble clic: calcula ahora la vista del día (ADR-0016) con el último cierre. No genera señales.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0radar.ps1" vista -Ahora
pause
