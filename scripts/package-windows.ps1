param(
  [string]$ReleaseRoot = '',
  [string]$OutputPath = ''
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'release-routing.ps1')
$repo = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $repo
$manifest = Get-Content -LiteralPath package.json -Raw -Encoding UTF8 | ConvertFrom-Json
$version = $manifest.version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Unexpected version' }
if (!(Select-String -LiteralPath src/shared/application-identity.ts -SimpleMatch "APPLICATION_VERSION = '$version'")) { throw 'Application version mismatch' }
# 发布路由:默认解析到 Git 主工作树同级目录;嵌套/外部 worktree 同样得到预期位置。
$plan = Get-PlwReleasePlan -RepoRoot $repo -Version $version -ExplicitRoot $ReleaseRoot -ExplicitOutput $OutputPath
Assert-PlwReleaseRouting -Plan $plan
$dest = $plan.releaseDir
Write-Host "Release root: $($plan.releaseRoot)"
Write-Host "Target: $($plan.outputPath)"
$stage = Join-Path $repo ('release\plw-pack-' + [guid]::NewGuid())
function Assert-ReleaseLocation([string]$path) {
  $item = Get-Item -LiteralPath $path
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Unexpected link: $path" }
  $acl = Get-Acl -LiteralPath $path
  $label = $acl.GetSecurityDescriptorSddlForm([Security.AccessControl.AccessControlSections]::All)
  $check = (icacls.exe $path /L) -join ' '
  if ($LASTEXITCODE -ne 0 -or $label -match ';;;LW\)' -or $check -match 'Low Mandatory Level|S-1-16-4096') { throw "Unsafe release location: $path" }
}
$base = Split-Path $dest
if (!(Test-Path $base)) { New-Item -ItemType Directory -Path $base | Out-Null }
Assert-ReleaseLocation $base
if (!(Test-Path $dest)) { New-Item -ItemType Directory -Path $dest | Out-Null }
Assert-ReleaseLocation $dest
$filename = $plan.fileName
$out = $plan.outputPath
# 实际输出位置的父目录也要做安全断言(显式 OutputPath 时可能与 $dest 不同)
$outDir = Split-Path -Parent $out
if (-not (Test-Path -LiteralPath $outDir)) { throw "Output directory does not exist: $outDir" }
Assert-ReleaseLocation $outDir
if (Test-Path $out) { throw "Existing release will not be overwritten: $out" }
if (Test-Path "$out.sha256") { throw "Existing checksum file will not be overwritten: $out.sha256" }
New-Item -ItemType Directory -Path $stage | Out-Null

$env:ELECTRON_CACHE = Join-Path $repo '.electron-cache'
$env:ELECTRON_BUILDER_CACHE = Join-Path $repo '.electron-builder-cache'
$env:TEMP = $stage
$env:TMP = $stage
$build = Join-Path $stage 'out'
Write-Host "Staging: $build"
& .\node_modules\.bin\electron-builder.cmd --win nsis --x64 --publish never "--config.directories.output=$build"
if ($LASTEXITCODE) { throw 'NSIS build failed' }
$src = Join-Path $build $filename
$inputFile = [IO.File]::OpenRead($src)
try {
  $outputFile = [IO.File]::Open($out, 'CreateNew', 'Write', 'None')
  try { $inputFile.CopyTo($outputFile); $outputFile.Flush($true) } finally { $outputFile.Dispose() }
} finally { $inputFile.Dispose() }
Assert-ReleaseLocation $out
$hash = (Get-FileHash -LiteralPath $out -Algorithm SHA256).Hash
if ($hash -ne (Get-FileHash -LiteralPath $src -Algorithm SHA256).Hash -or (Get-Item -LiteralPath $out).VersionInfo.ProductVersion -ne $version) { throw 'Release verification failed' }
# 校验文件同样不允许覆盖已存在的同名文件
$shaPath = "$out.sha256"
$shaContent = "$hash  $filename`r`n"
$shaEncoding = New-Object System.Text.UTF8Encoding($true)
$shaFile = [IO.File]::Open($shaPath, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
try {
  $preamble = $shaEncoding.GetPreamble()
  $shaFile.Write($preamble, 0, $preamble.Length)
  $shaBytes = $shaEncoding.GetBytes($shaContent)
  $shaFile.Write($shaBytes, 0, $shaBytes.Length)
  $shaFile.Flush($true)
} finally { $shaFile.Dispose() }
Write-Host "$out $hash"
