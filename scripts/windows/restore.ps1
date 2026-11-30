#Requires -Version 5.1
<#
AI Radar DB 복원 (Windows). 현재 DB 의 모든 데이터가 이 덤프로 바뀐다.
사용: powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\windows\restore.ps1 -Dump C:\Users\me\ai-radar-backups\radar-....sql.gz
#>
param(
    [Parameter(Mandatory = $true)][string]$Dump
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$file = (Resolve-Path -Path $Dump).Path

Write-Output "복원 대상 파일: $file"
Write-Output '현재 DB 의 모든 데이터가 삭제되고 이 덤프로 바뀝니다.'
$answer = Read-Host "계속하려면 'restore' 를 입력하세요"
if ($answer -ne 'restore') { Write-Output '취소했습니다.'; exit 1 }

# compose 파일을 -f 로 지정하고 덤프가 있는 폴더에서 실행: cp 의 로컬 경로에 'C:' 콜론이 들어가지 않게
$compose = @('compose', '-f', (Join-Path $repo 'docker-compose.yml'))
Push-Location (Split-Path -Parent $file)
try {
    docker @compose up -d db
    $ready = $false
    for ($i = 0; $i -lt 30; $i++) {
        docker @compose exec -T db sh -c 'pg_isready -q -U $POSTGRES_USER -d $POSTGRES_DB'
        if ($LASTEXITCODE -eq 0) { $ready = $true; break }
        Start-Sleep -Seconds 2
    }
    if (-not $ready) { throw 'db 가 준비되지 않았습니다' }

    Write-Output 'web/worker/api 중지...'
    docker @compose stop web worker api

    docker @compose cp (Split-Path -Leaf $file) 'db:/tmp/radar-restore.sql.gz'
    if ($LASTEXITCODE -ne 0) { throw "덤프 파일 복사 실패 (exit $LASTEXITCODE)" }

    Write-Output 'public 스키마 초기화 후 복원...'
    # PowerShell 5.1 은 네이티브 명령 인자 안의 큰따옴표를 지우므로 SQL 은 sh 의 작은따옴표로 감싼다('' = ')
    docker @compose exec -T db sh -c 'gzip -t /tmp/radar-restore.sql.gz && psql -v ON_ERROR_STOP=1 -q -U $POSTGRES_USER -d $POSTGRES_DB -c ''DROP SCHEMA public CASCADE; CREATE SCHEMA public; CREATE EXTENSION IF NOT EXISTS vector;'' && gunzip -c /tmp/radar-restore.sql.gz | psql -v ON_ERROR_STOP=1 -q -U $POSTGRES_USER -d $POSTGRES_DB'
    if ($LASTEXITCODE -ne 0) { throw "복원 실패 (exit $LASTEXITCODE). 서비스는 중지된 상태입니다." }
    docker @compose exec -T db rm -f /tmp/radar-restore.sql.gz | Out-Null

    Write-Output '서비스 재시작...'
    docker @compose up -d
    Write-Output '복원 완료.'
}
finally {
    Pop-Location
}
