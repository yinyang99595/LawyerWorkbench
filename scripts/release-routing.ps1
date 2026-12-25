# 发布路由解析(LawyerWorkbench 打包与发布前置校验共用)
# 目标:无论从主工作树、仓库内嵌套 worktree 还是外部 worktree 打包,发布根目录都解析到
# Git 主工作树的同级目录(即 <主工作树父目录>/LawyerWorkbench-Releases/<版本>)。
# 安全边界:发布根/发布目录/输出路径都不得落在 Git 主工作树、当前工作树或任何已登记
# worktree 内部(含目录自身);路径判断基于解析目录联接点后的真实写入位置,不依赖未经
# 解析的字符串前缀。识别不到主工作树或工作树列表时明确失败,不允许静默回退。

Set-StrictMode -Version Latest

function Invoke-PlwGit {
    param(
        [Parameter(Mandatory = $true)][string]$RepoRoot,
        [Parameter(Mandatory = $true)][string[]]$GitArgs
    )
    $output = & git -C $RepoRoot @GitArgs 2>&1
    if ($LASTEXITCODE -ne 0) {
        throw "git $($GitArgs -join ' ') 执行失败: $($output -join ' ')"
    }
    return (($output | ForEach-Object { "$_" }) -join [string][char]10).Trim()
}

# 规范化路径:逐段解析目录联接点/符号链接,得到真实写入位置。
# 无法解析链接目标时明确失败,不做乐观假设。
function Get-PlwCanonicalPath {
    param([Parameter(Mandatory = $true)][string]$Path)

    $full = [IO.Path]::GetFullPath($Path)
    $root = [IO.Path]::GetPathRoot($full)
    if (-not $root) {
        throw "无法解析路径的根目录: $Path"
    }
    $current = $root
    $rest = $full.Substring($root.Length)
    foreach ($segment in ($rest -split '[\\/]' | Where-Object { $_ -ne '' })) {
        $current = Join-Path $current $segment
        if (-not (Test-Path -LiteralPath $current)) { continue }
        $item = Get-Item -LiteralPath $current -Force
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            $target = $null
            if ($item.PSObject.Properties['Target']) { $target = @($item.Target)[0] }
            if (-not $target) {
                throw "无法解析链接目标,拒绝放行: $current"
            }
            if (-not [IO.Path]::IsPathRooted($target)) {
                $parent = Split-Path -Parent $current
                if (-not $parent) { $parent = $root }
                $target = Join-Path $parent $target
            }
            $current = [IO.Path]::GetFullPath($target)
        }
    }
    return $current
}

# 解析 Git 主工作树根目录(所有 worktree 共用同一个 .git 目录)
function Get-PlwMainWorkTree {
    param([Parameter(Mandatory = $true)][string]$RepoRoot)

    if (-not (Test-Path -LiteralPath $RepoRoot)) {
        throw "仓库路径不存在: $RepoRoot"
    }
    $resolvedRepo = (Resolve-Path -LiteralPath $RepoRoot).Path

    $commonDir = ''
    try {
        $commonDir = Invoke-PlwGit -RepoRoot $resolvedRepo -GitArgs @('rev-parse', '--path-format=absolute', '--git-common-dir')
    } catch {
        throw "无法确定 Git 主工作树: $resolvedRepo 不是可用的 Git 仓库($($_.Exception.Message))"
    }
    if (-not $commonDir) {
        throw "无法确定 Git 主工作树: $resolvedRepo 不是可用的 Git 仓库"
    }

    $commonPath = $commonDir -replace '/', '\'
    if ((Split-Path -Leaf $commonPath) -eq '.git') {
        $root = Split-Path -Parent $commonPath
    } else {
        $root = $commonPath
    }

    # 交叉校验:git worktree list 的第一条即主工作树
    try {
        $listing = Invoke-PlwGit -RepoRoot $resolvedRepo -GitArgs @('worktree', 'list', '--porcelain')
        $first = ($listing -split [string][char]10 | Where-Object { $_ -like 'worktree *' } | Select-Object -First 1)
        if ($first) {
            $root = ($first -replace '^worktree ', '') -replace '/', '\'
        }
    } catch {
        # worktree list 不可用时退回 git-common-dir 推导结果
    }

    if (-not (Test-Path -LiteralPath $root)) {
        throw "Git 主工作树路径不存在: $root"
    }
    return (Resolve-Path -LiteralPath $root).Path
}

# 列出全部受保护的 Git 工作树根目录:主工作树 + 所有已登记 worktree + 当前工作树。
# 工作树列表不可靠时明确失败。
function Get-PlwWorkTreeRoots {
    param([Parameter(Mandatory = $true)][string]$RepoRoot)

    $roots = New-Object System.Collections.Generic.List[string]
    $main = Get-PlwMainWorkTree -RepoRoot $RepoRoot
    $roots.Add($main)

    $listing = ''
    try {
        $listing = Invoke-PlwGit -RepoRoot $RepoRoot -GitArgs @('worktree', 'list', '--porcelain')
    } catch {
        throw "无法可靠识别 Git 工作树列表,拒绝放行: $($_.Exception.Message)"
    }
    if (-not $listing) {
        throw "无法可靠识别 Git 工作树列表,拒绝放行"
    }

    foreach ($line in ($listing -split [string][char]10)) {
        if ($line -like 'worktree *') {
            $candidate = ($line -replace '^worktree ', '') -replace '/', '\'
            if (-not (Test-Path -LiteralPath $candidate)) { continue }
            $resolved = (Resolve-Path -LiteralPath $candidate).Path
            $known = $false
            foreach ($existing in $roots) {
                if ($existing.Equals($resolved, [StringComparison]::OrdinalIgnoreCase)) { $known = $true; break }
            }
            if (-not $known) { $roots.Add($resolved) }
        }
    }

    $current = (Resolve-Path -LiteralPath $RepoRoot).Path
    $known = $false
    foreach ($existing in $roots) {
        if ($existing.Equals($current, [StringComparison]::OrdinalIgnoreCase)) { $known = $true; break }
    }
    if (-not $known) { $roots.Add($current) }

    return $roots
}

# 解析发布根目录:显式参数 > 环境变量 PLW_RELEASE_ROOT > 主工作树同级目录
function Resolve-PlwReleaseRoot {
    param(
        [Parameter(Mandatory = $true)][string]$RepoRoot,
        [string]$ExplicitRoot = ''
    )

    if ($ExplicitRoot) {
        $p = [IO.Path]::GetFullPath($ExplicitRoot)
        if (-not (Test-Path -LiteralPath $p -PathType Container)) {
            throw "显式发布根目录不存在或不是目录: $p"
        }
        return (Resolve-Path -LiteralPath $p).Path
    }
    if ($env:PLW_RELEASE_ROOT) {
        $p = [IO.Path]::GetFullPath($env:PLW_RELEASE_ROOT)
        if (-not (Test-Path -LiteralPath $p -PathType Container)) {
            throw "环境变量 PLW_RELEASE_ROOT 指向的目录不存在或不是目录: $p"
        }
        return (Resolve-Path -LiteralPath $p).Path
    }

    $mainWorkTree = Get-PlwMainWorkTree -RepoRoot $RepoRoot
    $parent = Split-Path -Parent $mainWorkTree
    if (-not $parent) {
        throw "无法确定发布根目录: 主工作树 $mainWorkTree 没有上级目录"
    }
    return $parent
}

# 路径归属判断:目录自身与其后代都算“位于内部”。
# 比较基于规范化(联接点已解析)路径,大小写不敏感。
function Test-PlwPathInside {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string]$Root
    )
    $p = (Get-PlwCanonicalPath -Path $Path).TrimEnd('\', '/')
    $r = (Get-PlwCanonicalPath -Path $Root).TrimEnd('\', '/')
    if ($p.Equals($r, [StringComparison]::OrdinalIgnoreCase)) {
        return $true
    }
    return $p.StartsWith($r + '\', [StringComparison]::OrdinalIgnoreCase)
}

# 生成发布计划:目标目录与目标安装包路径
function Get-PlwReleasePlan {
    param(
        [Parameter(Mandatory = $true)][string]$RepoRoot,
        [Parameter(Mandatory = $true)][string]$Version,
        [string]$ExplicitRoot = '',
        [string]$ExplicitOutput = ''
    )

    $resolvedRepo = (Resolve-Path -LiteralPath $RepoRoot).Path
    $mainWorkTree = Get-PlwMainWorkTree -RepoRoot $resolvedRepo
    $workTreeRoots = Get-PlwWorkTreeRoots -RepoRoot $resolvedRepo
    $releaseRoot = Resolve-PlwReleaseRoot -RepoRoot $resolvedRepo -ExplicitRoot $ExplicitRoot
    $dest = Join-Path $releaseRoot (Join-Path 'LawyerWorkbench-Releases' $Version)
    $fileName = "LawyerWorkbench-Setup-$Version.exe"

    if ($ExplicitOutput) {
        $out = [IO.Path]::GetFullPath($ExplicitOutput)
        $outDir = Split-Path -Parent $out
        if (-not $outDir) { throw "显式输出路径缺少上级目录: $ExplicitOutput" }
        if (-not (Test-Path -LiteralPath $outDir -PathType Container)) {
            throw "显式输出路径的目录不存在: $outDir"
        }
    } else {
        $out = Join-Path $dest $fileName
    }
    $shaPath = "$out.sha256"

    return [ordered]@{
        repoRoot          = $resolvedRepo
        mainWorkTree      = $mainWorkTree
        workTreeRoots     = @($workTreeRoots)
        releaseRoot       = $releaseRoot
        releaseDir        = $dest
        fileName          = $fileName
        outputPath        = $out
        outputSha256Path  = $shaPath
        version           = $Version
        releaseDirExists  = (Test-Path -LiteralPath $dest)
        outputExists      = (Test-Path -LiteralPath $out)
        outputSha256Exists = (Test-Path -LiteralPath $shaPath)
    }
}

# 发布路由前置校验:可机械判断的错误在此拦截
function Assert-PlwReleaseRouting {
    param([Parameter(Mandatory = $true)]$Plan)

    $roots = @($Plan.workTreeRoots)
    $targets = @(
        [ordered]@{ label = '发布根目录'; path = $Plan.releaseRoot },
        [ordered]@{ label = '发布目录'; path = $Plan.releaseDir },
        [ordered]@{ label = '安装包输出路径'; path = $Plan.outputPath }
    )
    foreach ($target in $targets) {
        foreach ($root in $roots) {
            if (Test-PlwPathInside -Path $target.path -Root $root) {
                throw "$($target.label)位于仓库内部(含 Git 主工作树与已登记工作树),会污染源码树: $($target.path) [工作树根: $root]"
            }
        }
    }
    if ($Plan.outputExists) {
        throw "已有发布件不会被覆盖: $($Plan.outputPath)"
    }
    if ($Plan.outputSha256Exists) {
        throw "已有校验文件不会被覆盖: $($Plan.outputSha256Path)"
    }
}