# Registers a Windows Task Scheduler job that runs the incremental pipeline
# every day at 06:00. Run once from an elevated-or-not PowerShell.
$root = Split-Path $PSScriptRoot -Parent
$python = Join-Path $root "backend\.venv\Scripts\python.exe"

$action = New-ScheduledTaskAction -Execute $python `
    -Argument "-m pipeline.run daily" `
    -WorkingDirectory (Join-Path $root "backend")
$trigger = New-ScheduledTaskTrigger -Daily -At 6:00AM

Register-ScheduledTask -TaskName "NYCRealEstateMap daily ingest" `
    -Action $action -Trigger $trigger `
    -Description "Pulls the 90-day tail of NYC DOF sales and refreshes stats."

Write-Host "Scheduled task registered: 'NYCRealEstateMap daily ingest' (daily 06:00)"
