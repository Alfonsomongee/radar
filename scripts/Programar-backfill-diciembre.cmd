@echo off
rem Doble clic una vez: programa la descarga del histórico de Tiingo para el 2026-12-01 a las 07:00
rem (01:00 en Nueva York, ya con el cupo mensual renovado), 18 horas, tarea de tu usuario.
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$a = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-NoProfile -ExecutionPolicy Bypass -WindowStyle Minimized -File \"%~dp0radar.ps1\" backfill -Horas 18' -WorkingDirectory '%~dp0..';" ^
  "$t = New-ScheduledTaskTrigger -Once -At ([datetime]'2026-12-01T07:00:00');" ^
  "$s = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 19);" ^
  "Register-ScheduledTask -TaskName 'Radar backfill diciembre' -Action $a -Trigger $t -Settings $s -Force | Out-Null;" ^
  "Get-ScheduledTask 'Radar backfill diciembre' | Get-ScheduledTaskInfo | Format-List TaskName, NextRunTime"
pause
