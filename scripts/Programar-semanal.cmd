@echo off
rem Doble clic una vez: crea la tarea «Radar semanal», de tu usuario y sin permisos de
rem administrador. Cada lunes a las 8:00 (hora de Madrid) lanza la ejecución semanal con el
rem cierre del viernes, antes de introducir las órdenes del lunes (O2, 15:30). Solo corre con la
rem sesión iniciada; si el PC estaba apagado a esa hora, se lanza al encenderlo.
rem Para quitarla: Unregister-ScheduledTask "Radar semanal"
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$a = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"%~dp0radar.ps1\" semanal' -WorkingDirectory '%~dp0..';" ^
  "$t = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday -At '08:00';" ^
  "$s = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 4);" ^
  "Register-ScheduledTask -TaskName 'Radar semanal' -Action $a -Trigger $t -Settings $s -Force | Out-Null;" ^
  "Get-ScheduledTask 'Radar semanal' | Get-ScheduledTaskInfo | Format-List TaskName, NextRunTime"
pause
