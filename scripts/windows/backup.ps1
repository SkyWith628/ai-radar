#Requires -Version 5.1
<#
AI Radar DB 백업 (Windows).
컨테이너 안에서 pg_dump | gzip 으로 만들고 docker compose cp 로 꺼낸다(PowerShell 파이프로 바이너리를 넘기지 않는다).
사용: powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\backup.ps1
#>
param(
    [string]$BackupDir = (Join-Path $env:USERPROFILE 'ai-radar-backups'),
    [int]$KeepDays = 14
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$dir = [System.IO.Path]::GetFullPath($BackupDir)

if ($dir.StartsWith($repo, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw "백업 폴더가 레포 안에 있으면 안 됩니다: $dir"
}
if ($dir -match 'OneDrive|Dropbox|Google Drive|iCloud') {
    throw "클라우드 동기화 폴더에는 백업하지 않습니다: $dir"
}
New-Item -ItemType Directory -Force -Path $dir | Out-Null

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$dest = Join-Path $dir "radar-$stamp.sql.gz"
$inContainer = '/tmp/radar-backup.sql.gz'
# compose 파일을 -f 로 지정하고 백업 폴더에서 실행: cp 의 로컬 경로에 'C:' 같은 콜론이 들어가지 않게
$compose = @('compose', '-f', (Join-Path $repo 'docker-compose.yml'))
$partial = "radar-$stamp.sql.gz.partial"

Push-Location $dir
try {
    # 작은따옴표 문자열: PowerShell 이 $ 를 풀지 않고 컨테이너의 sh 가 환경 변수로 푼다
    docker @compose exec -T db sh -c 'pg_dump -U $POSTGRES_USER -d $POSTGRES_DB --no-owner | gzip -9 > /tmp/radar-backup.sql.gz && gzip -t /tmp/radar-backup.sql.gz'
    if ($LASTEXITCODE -ne 0) { throw "pg_dump 실패 (exit $LASTEXITCODE)" }
    docker @compose cp "db:$inContainer" $partial
    if ($LASTEXITCODE -ne 0) { throw "백업 파일 복사 실패 (exit $LASTEXITCODE)" }
    Move-Item -Force -Path $partial -Destination $dest
}
finally {
    docker @compose exec -T db rm -f $inContainer | Out-Null
    Pop-Location
}

Get-ChildItem -Path $dir -Filter 'radar-*.sql.gz' |
    Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-$KeepDays) } |
    Remove-Item -Force

$size = [math]::Round((Get-Item $dest).Length / 1MB, 1)
Write-Output "백업 완료: $dest ($size MB)"
