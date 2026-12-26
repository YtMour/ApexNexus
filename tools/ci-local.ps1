# ApexNexus 本地 CI（波 O）：GitHub Actions 那套全流程搬回本地跑。
#
# 为什么搬回来：每推一次 GitHub 发一封 run 邮件占邮箱；本地一条命令把
# go 静态检查 / 单测 / 编译 / 前端类型 / 生产构建 / 干净卷端到端全过一遍，
# 推之前心里有数。GitHub 侧只留 workflow_dispatch 手动兜底。
#
# 用法（仓库根目录或任意目录都行）：
#   pwsh -File tools/ci-local.ps1              # 全流程
#   pwsh -File tools/ci-local.ps1 -SkipFront   # 只跑后端 + e2e
#   pwsh -File tools/ci-local.ps1 -SkipE2E     # 只跑静态 + 构建（最快）
#
# e2e 段用 docker-compose.cirepro.yml 起干净卷栈（独立 *-ci 卷 + 49xxx 端口），
# 与日常开发栈（apexnexus-* 容器）并存互不打架；跑完 down + 删卷收摊。
[CmdletBinding()]
param(
  [switch]$SkipFront,
  [switch]$SkipE2E
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$gofmt = "C:\Program Files\Go\bin\gofmt.exe"
$go = "C:\Program Files\Go\bin\go.exe"
$failed = @()

function Step([string]$name, [scriptblock]$body) {
  Write-Host "`n=== $name ===" -ForegroundColor Cyan
  try { & $body } catch {
    $failed += $name
    Write-Host "  FAIL $name : $_" -ForegroundColor Red
  }
}

# 版本节奏闸（波 P114）：规矩见 docs/VERSIONING.md，闸在 tools/version-gate.mjs。
# 放最前面跑——它 20ms 出结果，而 patch 跳错帽 / 三处版本不同步是要在推之前知道的。
Step "版本节奏闸" {
  Push-Location $root
  $out = & node (Join-Path $root "tools/version-gate.mjs") 2>&1
  $code = $LASTEXITCODE
  Pop-Location
  $out | Write-Host
  if ($code -ne 0) { throw "version-gate 退出码 $code（明细看上面 ✘ 行）" }
}

Step "gofmt -l backend" {
  $out = & $gofmt -l (Join-Path $root "backend")
  if ($out) { throw "存在未格式化文件：`n$out" }
}
Step "go vet" { & $go -C (Join-Path $root "backend") vet ./... }
Step "go test -count=1" { & $go -C (Join-Path $root "backend") test ./... -count=1 }
Step "go build" { & $go -C (Join-Path $root "backend") build -trimpath -o (Join-Path $env:TEMP "apexnexus-api-ci.exe") "./cmd/api" }

if (-not $SkipFront) {
  Step "tsc --noEmit" { Push-Location (Join-Path $root "frontend"); npx.cmd tsc -p tsconfig.json --noEmit; Pop-Location }
  Step "vite build" { Push-Location (Join-Path $root "frontend"); npm.cmd run build; Pop-Location }
}

if (-not $SkipE2E) {
  Step "干净卷 compose e2e" {
    $env:API_PORT = "49880"; $env:WEB_PORT = "49773"; $env:POSTGRES_PORT = "49532"; $env:REDIS_PORT = "49379"
    $env:SEED_DEMO = "true"; $env:CAPTCHA_DEV_CODE = "246810"
    $env:RATE_LIMIT_ENABLED = "false"; $env:SIGNUP_DAILY_LIMIT = "200"
    Push-Location $root
    docker compose -f docker-compose.yml -f docker-compose.cirepro.yml up -d --build
    $healthy = $false
    for ($i = 1; $i -le 60; $i++) {
      try { $null = Invoke-RestMethod -Uri "http://127.0.0.1:49880/api/health" -TimeoutSec 3; $healthy = $true; break } catch { Start-Sleep 5 }
    }
    if (-not $healthy) { Pop-Location; throw "API 未在 300s 内就绪" }
    $env:API_BASE = "http://127.0.0.1:49880/api"
    Push-Location (Join-Path $root "frontend")
    node scripts/api-e2e.mjs
    $e2e = $LASTEXITCODE
    Pop-Location
    # 收摊：down 不加 -v（同项目名会扫掉日常栈的真卷），ci 卷手动删。
    Push-Location $root
    docker compose -f docker-compose.yml -f docker-compose.cirepro.yml down | Out-Null
    docker volume rm apexnexus-pgdata-ci apexnexus-redisdata-ci apexnexus-uploads-ci 2>$null
    Pop-Location
    if ($e2e -ne 0) { throw "api-e2e 退出码 $e2e（明细看上面 FAIL 行）" }
  }
}

Write-Host "`n===== 本地 CI 结果 =====" -ForegroundColor Cyan
if ($failed.Count -eq 0) { Write-Host "  全部通过" -ForegroundColor Green }
else { $failed | ForEach-Object { Write-Host "  FAIL $_" -ForegroundColor Red }; exit 1 }