$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $repo
$manifest = Get-Content -LiteralPath package.json -Raw -Encoding UTF8 | ConvertFrom-Json
$version = $manifest.version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Unexpected version' }
if (!(Select-String -LiteralPath src/shared/application-identity.ts -SimpleMatch "APPLICATION_VERSION = '$version'")) { throw 'Application version mismatch' }
$dest = Join-Path (Split-Path -Parent $repo) "LawyerWorkbench-Releases\$version"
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
$filename = "LawyerWorkbench-Setup-$version.exe"
$out = Join-Path $dest $filename
if (Test-Path $out) { throw "Existing release will not be overwritten: $out" }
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
Set-Content -LiteralPath "$out.sha256" -Value "$hash  $filename" -Encoding UTF8
Write-Host "$out $hash"

