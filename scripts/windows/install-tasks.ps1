#Requires -Version 5.1
<#
작업 스케줄러에 백업(매일 04:00)과 헬스체크(10분마다)를 등록한다. 현재 사용자로, 로그인해 있을 때 실행된다
(Docker Desktop 도 로그인해야 돌기 때문).
사용:  powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\install-tasks.ps1
제거:  powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\install-tasks.ps1 -Uninstall
#>
param([switch]$Uninstall)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$tasks = @(
    @{ Name = 'AI Radar Backup'; Script = 'backup.ps1' },
    @{ Name = 'AI Radar Healthcheck'; Script = 'healthcheck.ps1' }
)

if ($Uninstall) {
    foreach ($t in $tasks) {
        Unregister-ScheduledTask -TaskName $t.Name -Confirm:$false -ErrorAction SilentlyContinue
        Write-Output "제거: $($t.Name)"
    }
    return
}

$ps = (Get-Command powershell.exe).Source
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -MultipleInstances IgnoreNew

foreach ($t in $tasks) {
    $file = Join-Path $PSScriptRoot $t.Script
    # 작업 스케줄러 API 로 넘기는 문자열이라 큰따옴표를 그대로 써도 된다
    $action = New-ScheduledTaskAction -Execute $ps `
        -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$file`"" `
        -WorkingDirectory $repo
    if ($t.Script -eq 'backup.ps1') {
        $trigger = New-ScheduledTaskTrigger -Daily -At '04:00'
    }
    else {
        # 시작 1분 뒤부터 10분마다 무기한 반복
        $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) `
            -RepetitionInterval (New-TimeSpan -Minutes 10)
    }
    Register-ScheduledTask -TaskName $t.Name -Action $action -Trigger $trigger `
        -Settings $settings -Description 'AI Radar 상시 구동' -Force | Out-Null
    Write-Output "등록: $($t.Name)"
}
Write-Output '확인: 작업 스케줄러 > 작업 스케줄러 라이브러리 에서 AI Radar 로 시작하는 작업 2개'
