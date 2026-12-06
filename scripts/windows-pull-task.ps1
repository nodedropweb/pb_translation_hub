# Richtet die Windows-Aufgabe ein, die die Sicherungen des Hubs auf diesen PC holt (scripts/pull-backup.sh in WSL).
# Aufruf in der PowerShell (ohne Administratorrechte):
#   powershell -ExecutionPolicy Bypass -File windows-pull-task.ps1
# Entfernen:  Unregister-ScheduledTask -TaskName 'PB Translation Hub - zweite Sicherung'
param(
  [string]$Distribution = 'Ubuntu-26.04',
  [string]$LinuxUser = 'drupal',
  [string]$Script = '/home/drupal/pb_translation_hub/scripts/pull-backup.sh',
  [string]$TaskName = 'PB Translation Hub - zweite Sicherung'
)
$ErrorActionPreference = 'Stop'
$me = "$env:USERDOMAIN\$env:USERNAME"
# conhost --headless: kein aufblitzendes Fenster.
$action = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument "--headless wsl.exe -d $Distribution -u $LinuxUser --exec $Script"
# Täglich um 12 Uhr; verpasste Termine werden nachgeholt. Zusätzlich 10 Minuten nach der Anmeldung.
$daily = New-ScheduledTaskTrigger -Daily -At '12:00'
$logon = New-ScheduledTaskTrigger -AtLogOn -User $me
$logon.Delay = 'PT10M'
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -ExecutionTimeLimit (New-TimeSpan -Hours 2) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId $me -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $daily, $logon -Settings $settings -Principal $principal -Force `
  -Description 'Holt die täglichen Sicherungen des PB Translation Hub nach D:\Backups\pb-translation-hub. Probleme stehen dort in WARNUNG.txt.' | Out-Null
Get-ScheduledTask -TaskName $TaskName | Select-Object TaskName, State
