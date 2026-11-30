#Requires -Version 5.1
<#
AI Radar 헬스체크 (Windows). 작업 스케줄러가 10분마다 돌린다.
- API 응답, 컨테이너 4개 실행 여부, 워커 신선도(마지막 파이프라인 이벤트가 오래됐는지)를 본다.
- 정상 → 문제로 바뀔 때만 알림(풍선 알림)을 띄우고, 매번 로그를 남긴다.
로그: %LOCALAPPDATA%\ai-radar\health.log
#>
param(
    [string]$BaseUrl = 'http://localhost:5173',
    [int]$StaleMinutes = 90,  # 수집 주기(30분)의 3배 동안 이벤트가 없으면 워커가 멈춘 것으로 본다
    [switch]$NoNotify
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$logDir = Join-Path $env:LOCALAPPDATA 'ai-radar'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$log = Join-Path $logDir 'health.log'
$stateFile = Join-Path $logDir 'health.state'

$problems = New-Object System.Collections.Generic.List[string]

try {
    $h = Invoke-RestMethod -Uri "$BaseUrl/api/health" -TimeoutSec 5
    if ($h.status -ne 'ok') { $problems.Add('api health 응답 이상') }
}
catch { $problems.Add("api 응답 없음: $($_.Exception.Message)") }

Push-Location $repo
try { $running = @(docker compose ps --status running --services) }
catch { $running = @() }
finally { Pop-Location }
foreach ($svc in @('db', 'api', 'worker', 'web')) {
    if ($running -notcontains $svc) { $problems.Add("$svc 컨테이너가 실행 중이 아님") }
}

try {
    $ev = @(Invoke-RestMethod -Uri "$BaseUrl/api/events/recent?limit=1" -TimeoutSec 5)
    if ($ev.Count -gt 0) {
        $age = (Get-Date) - [datetime]$ev[$ev.Count - 1].created_at
        if ($age.TotalMinutes -gt $StaleMinutes) {
            $problems.Add("워커 이벤트가 $([int]$age.TotalMinutes)분째 없음")
        }
    }
}
catch { }  # API 장애는 위에서 이미 잡았다

$now = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
$prev = if (Test-Path $stateFile) { (Get-Content $stateFile -Raw).Trim() } else { 'ok' }

if ($problems.Count -eq 0) {
    if ($prev -ne 'ok') { Add-Content -Path $log -Value "$now RECOVERED" }
    Set-Content -Path $stateFile -Value 'ok'
    exit 0
}

$msg = $problems -join '; '
Add-Content -Path $log -Value "$now FAIL $msg"
Set-Content -Path $stateFile -Value 'fail'
if ($prev -eq 'ok' -and -not $NoNotify) {
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    $n = New-Object System.Windows.Forms.NotifyIcon
    $n.Icon = [System.Drawing.SystemIcons]::Warning
    $n.Visible = $true
    $n.ShowBalloonTip(10000, 'AI Radar 이상', $msg, [System.Windows.Forms.ToolTipIcon]::Warning)
    Start-Sleep -Seconds 8
    $n.Dispose()
}
exit 1
