@echo off
rem Doble clic antes de dormir: 10 horas de descarga del histórico de Tiingo (cupo mensual del plan gratuito).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0radar.ps1" backfill -Horas 10
pause
