@echo off
rem Doble clic: registro diario y avisos (estados de señales, stops, resultados).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0radar.ps1" diario
pause
