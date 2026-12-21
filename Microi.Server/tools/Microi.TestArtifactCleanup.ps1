function Remove-MicroiOwnedTestArtifacts {
    [CmdletBinding()]
    param([string]$ArtifactTarget, [string]$ArtifactLink, [Parameter(Mandatory=$true)][string]$ResultsDirectory)
    . (Join-Path $PSScriptRoot 'Microi.ArtifactSafety.ps1')

    # 只接收本次入口新建并记录的路径；已有目录不取得所有权。
    $results = [IO.Path]::GetFullPath($ResultsDirectory)
    if ($ArtifactTarget) {
        $target = [IO.Path]::GetFullPath($ArtifactTarget)
        $expected = [IO.Path]::GetFullPath((Join-Path $results '.net-artifacts'))
        if ($target -ne $expected -or $target -eq $results) { throw 'Owned test artifact target escaped its results directory.' }
        Assert-MicroiArtifactTree -LiteralPath $target
    }
    if ($ArtifactLink) {
        $link = [IO.Path]::GetFullPath($ArtifactLink)
        if (-not $ArtifactTarget) { throw 'An owned artifact link requires its owned target.' }
        Assert-MicroiArtifactPath -LiteralPath ([IO.Path]::GetDirectoryName($link))
        $item = Get-Item -LiteralPath $link -Force -ErrorAction SilentlyContinue
        if ($null -ne $item) {
            $actualTarget = @($item.Target) | Select-Object -First 1
            if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -eq 0 -or
                [string]::IsNullOrWhiteSpace($actualTarget) -or [IO.Path]::GetFullPath($actualTarget) -ne $target) {
                throw "Owned artifact link identity changed: $link"
            }
            # 非递归移除链接本身，不能沿链接删除目标。
            [IO.Directory]::Delete($link)
        }
    }
    if ($ArtifactTarget -and (Test-Path -LiteralPath $target)) {
        Remove-Item -LiteralPath $target -Recurse -ErrorAction Stop
    }
    if (($ArtifactTarget -and (Test-Path -LiteralPath $target)) -or
        ($ArtifactLink -and (Get-Item -LiteralPath $link -Force -ErrorAction SilentlyContinue))) {
        throw 'Owned test artifact cleanup readback failed.'
    }
    [pscustomobject]@{ cleaned = $true; artifactTarget = $ArtifactTarget; artifactLink = $ArtifactLink }
}

function Remove-MicroiDuplicateCoverage {
    param(
        [Parameter(Mandatory=$true)][string]$ResultsDirectory,
        [Parameter(Mandatory=$true)][string]$TrxName,
        [Parameter(Mandatory=$true)][AllowEmptyCollection()][string[]]$ExistingNames
    )
    . (Join-Path $PSScriptRoot 'Microi.ArtifactSafety.ps1')
    if ($TrxName -notmatch '^[\w.-]+\.trx$' -or $TrxName -in $ExistingNames) { return 0 }
    $trx = Join-Path $ResultsDirectory $TrxName
    if (-not (Test-Path -LiteralPath $trx -PathType Leaf)) { return 0 }
    Assert-MicroiArtifactPath -LiteralPath $trx
    $newCopies = @(Get-ChildItem -LiteralPath $ResultsDirectory -Directory -Force | Where-Object {
        $_.Name -notin $ExistingNames -and $_.Name -match '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    })
    if ($newCopies.Count -ne 1) { return 0 }
    $collector = $newCopies[0].FullName
    Assert-MicroiArtifactPath -LiteralPath $collector
    $contents = @(Get-ChildItem -LiteralPath $collector -Force)
    if ($contents.Count -ne 1 -or $contents[0].Name -ne 'coverage.cobertura.xml' -or $contents[0].PSIsContainer) { return 0 }
    $copy = $contents[0]
    $deployment = $null
    $machine = $null
    $reader = [Xml.XmlReader]::Create($trx)
    try {
        while ($reader.Read()) {
            if ($reader.NodeType -ne [Xml.XmlNodeType]::Element) { continue }
            if ($reader.LocalName -eq 'Deployment') { $deployment = $reader.GetAttribute('runDeploymentRoot') }
            if ($reader.LocalName -eq 'A' -and $reader.GetAttribute('href') -match '^([\w.-]+)[\\/]coverage\.cobertura\.xml$') {
                $machine = $Matches[1]
            }
        }
    } finally { $reader.Dispose() }
    if (-not $deployment -or $deployment -in $ExistingNames -or $deployment -notmatch '^[\w-][\w. -]*$' -or
        -not $machine -or $machine -in '.','..') { return 0 }
    $report = Join-Path $ResultsDirectory "$deployment/In/$machine/coverage.cobertura.xml"
    Assert-MicroiArtifactPath -LiteralPath $report
    if (-not (Test-Path -LiteralPath $report -PathType Leaf) -or (Get-Item -LiteralPath $report).Length -ne $copy.Length) { return 0 }
    Assert-MicroiArtifactTree -LiteralPath $collector
    $source = [IO.File]::OpenRead($report)
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        $original = [BitConverter]::ToString($sha.ComputeHash($source))
        $duplicate = [IO.File]::OpenRead($copy.FullName)
        try {
            if ($original -ne [BitConverter]::ToString($sha.ComputeHash($duplicate))) { return 0 }
        } finally { $duplicate.Dispose() }
        Remove-Item -LiteralPath $copy.FullName -ErrorAction Stop
        if (@(Get-ChildItem -LiteralPath $collector -Force).Count -eq 0) {
            Remove-Item -LiteralPath $collector -ErrorAction Stop
        }
        if (Test-Path -LiteralPath $copy.FullName) { throw 'Duplicate coverage report cleanup failed.' }
        return $copy.Length
    } finally {
        $sha.Dispose()
        $source.Dispose()
    }
}
