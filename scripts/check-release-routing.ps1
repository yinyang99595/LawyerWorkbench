# 发布路由前置校验:在默认打包流程开始前拦截可机械判断的路由错误。
# 用法: powershell -NoProfile -File scripts/check-release-routing.ps1 [-RepoRoot <路径>] [-ReleaseRoot <路径>] [-OutputPath <文件>] [-Version <版本>] [-JsonPath <文件>]
# 退出码:0 = 路由可安全执行;1 = 路由错误(消息为中文可理解说明)。
param(
  [string]$RepoRoot = '',
  [string]$ReleaseRoot = '',
  [string]$OutputPath = '',
  [string]$Version = '',
  [string]$JsonPath = ''
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'release-routing.ps1')
if (-not $RepoRoot) { $RepoRoot = Split-Path -Parent $PSScriptRoot }

try {
  # 先确认这是可用的 Git 仓库/工作树,再读取版本信息
  $mainWorkTree = Get-PlwMainWorkTree -RepoRoot $RepoRoot
  if (-not $Version) {
    $manifest = Get-Content -LiteralPath (Join-Path $RepoRoot 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $Version = $manifest.version
  }
  $versionConsistent = $false
  $identityFile = Join-Path $RepoRoot 'src/shared/application-identity.ts'
  if (Test-Path -LiteralPath $identityFile) {
    $versionConsistent = [bool](Select-String -LiteralPath $identityFile -SimpleMatch "APPLICATION_VERSION = '$Version'")
    if (-not $versionConsistent) {
      throw "版本不一致: package.json = $Version,application-identity.ts 未声明相同版本"
    }
  }

  $plan = Get-PlwReleasePlan -RepoRoot $RepoRoot -Version $Version -ExplicitRoot $ReleaseRoot -ExplicitOutput $OutputPath
  Assert-PlwReleaseRouting -Plan $plan | Out-Null

  $report = [ordered]@{
    ok = $true
    version = $plan.version
    versionConsistent = $versionConsistent
    repoRoot = $plan.repoRoot
    mainWorkTree = $plan.mainWorkTree
    workTreeRoots = @($plan.workTreeRoots)
    releaseRoot = $plan.releaseRoot
    releaseDir = $plan.releaseDir
    fileName = $plan.fileName
    outputPath = $plan.outputPath
    outputSha256Path = $plan.outputSha256Path
    releaseDirExists = $plan.releaseDirExists
    outputExists = $plan.outputExists
    outputSha256Exists = $plan.outputSha256Exists
  }
  $json = $report | ConvertTo-Json -Depth 4
  if ($JsonPath) { $json | Set-Content -LiteralPath $JsonPath -Encoding UTF8 }
  Write-Output $json
  exit 0
} catch {
  $message = $_.Exception.Message
  Write-Output "发布路由前置校验失败: $message"
  exit 1
}