@echo off
rem Doble clic una vez: crea la tarea «Radar vista del dia», de tu usuario y sin permisos de
rem administrador. Cada 15 minutos, de 7:00 a 23:00, mira si en la web has pulsado
rem «Calcular vista del día» y, si es así, la calcula (ADR-0016). Solo corre con la sesión iniciada.
rem Para quitarla: Unregister-ScheduledTask "Radar vista del dia"
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$a = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"%~dp0radar.ps1\" vista' -WorkingDirectory '%~dp0..';" ^
  "$t = New-ScheduledTaskTrigger -Daily -At '07:00';" ^
  "$t.Repetition = (New-ScheduledTaskTrigger -Once -At '07:00' -RepetitionInterval (New-TimeSpan -Minutes 15) -RepetitionDuration (New-TimeSpan -Hours 16)).Repetition;" ^
  "$s = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 45);" ^
  "Register-ScheduledTask -TaskName 'Radar vista del dia' -Action $a -Trigger $t -Settings $s -Force | Out-Null;" ^
  "Get-ScheduledTask 'Radar vista del dia' | Get-ScheduledTaskInfo | Format-List TaskName, NextRunTime"
pause
