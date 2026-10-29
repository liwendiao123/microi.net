[CmdletBinding()]
param(
    [string]$SourceRoot = (Join-Path $PSScriptRoot '../../..'),
    [string]$OverlayRoot = '',
    [string]$FixtureDirectory = $PSScriptRoot,
    [ValidateSet('8.0', 'latest')][string]$LanguageVersion = 'latest'
)

$ErrorActionPreference = 'Stop'
$SourceRoot = (Resolve-Path -LiteralPath $SourceRoot).Path
$FixtureDirectory = (Resolve-Path -LiteralPath $FixtureDirectory).Path
$coreRoot = Join-Path $SourceRoot 'Microi.Server/Microi.Core'
$coreProject = Join-Path $coreRoot 'Microi.Core.csproj'
if (-not (Test-Path -LiteralPath $coreProject -PathType Leaf)) { throw 'Microi.Core source project is required.' }
if ($OverlayRoot) { $OverlayRoot = (Resolve-Path -LiteralPath $OverlayRoot).Path }
if ($IsWindows) {
    $memory = Get-CimInstance Win32_OperatingSystem
    if ([double]$memory.FreePhysicalMemory * 1KB -lt [Math]::Max(1.5GB, [double]$memory.TotalVisibleMemorySize * 1KB * 0.05)) {
        throw 'Available memory is below the repository build reserve.'
    }
}

# This executable compiles the real Core sources. Only external providers, locks,
# Redis and HTTP are replaced by the fixture; it never loads tenant credentials.
$sources = [Collections.Generic.Dictionary[string,string]]::new([StringComparer]::OrdinalIgnoreCase)
foreach ($file in Get-ChildItem -LiteralPath $coreRoot -Filter '*.cs' -Recurse -File) {
    $relative = [IO.Path]::GetRelativePath($coreRoot, $file.FullName).Replace('\','/')
    if ($relative -match '(^|/)(bin|obj)/') { continue }
    $sources[$relative] = $file.FullName
}
if ($OverlayRoot) {
    $overlayCore = Join-Path $OverlayRoot 'Microi.Server/Microi.Core'
    if (-not (Test-Path -LiteralPath $overlayCore -PathType Container)) { throw 'Overlay must contain Microi.Server/Microi.Core.' }
    foreach ($file in Get-ChildItem -LiteralPath $overlayCore -Filter '*.cs' -Recurse -File) {
        $relative = [IO.Path]::GetRelativePath($overlayCore, $file.FullName).Replace('\','/')
        if ($relative -match '(^|/)(bin|obj)/') { continue }
        $sources[$relative] = $file.FullName
    }
}
$fixtureFiles = @(Get-ChildItem -LiteralPath $FixtureDirectory -Filter '*.cs.fixture' -File | Sort-Object Name | Select-Object -ExpandProperty Name)
if ($fixtureFiles -notcontains 'RuntimeTests.cs.fixture' -or $fixtureFiles -notcontains 'RuntimeBridge.cs.fixture') { throw 'Runtime tests and bridge fixtures are required.' }
foreach ($name in $fixtureFiles) {
    if (-not (Test-Path -LiteralPath (Join-Path $FixtureDirectory $name) -PathType Leaf)) { throw "Missing fixture: $name" }
}
$runRoot = Join-Path $SourceRoot ('.tmp/native-large-asset-transfer-regression/' + [Guid]::NewGuid().ToString('N'))
[void](New-Item -ItemType Directory -Path $runRoot)
function Escape-Xml([string]$value) { [Security.SecurityElement]::Escape($value) }
$items = [Collections.Generic.List[string]]::new()
[xml]$original = Get-Content -LiteralPath $coreProject -Raw
foreach ($node in $original.Project.ItemGroup.PackageReference) {
    if ($node) { $items.Add($node.OuterXml) }
}
foreach ($node in $original.Project.ItemGroup.ProjectReference) {
    if ($node) {
        $path = [IO.Path]::GetFullPath((Join-Path $coreRoot $node.Include))
        $items.Add('<ProjectReference Include="' + (Escape-Xml $path) + '" />')
    }
}
foreach ($node in $original.Project.ItemGroup.EmbeddedResource) {
    if ($node) {
        $path = [IO.Path]::GetFullPath((Join-Path $coreRoot $node.Include))
        $items.Add('<EmbeddedResource Include="' + (Escape-Xml $path) + '" LogicalName="' + (Escape-Xml $node.LogicalName) + '" />')
    }
}
foreach ($entry in $sources.GetEnumerator() | Sort-Object Key) {
    $items.Add('<Compile Include="' + (Escape-Xml $entry.Value) + '" />')
}
foreach ($name in $fixtureFiles) {
    $destination = Join-Path $runRoot ($name -replace '\.fixture$','')
    Copy-Item -LiteralPath (Join-Path $FixtureDirectory $name) -Destination $destination
    $items.Add('<Compile Include="' + (Escape-Xml $destination) + '" />')
}
$xml = @'
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
    <OutputType>Exe</OutputType>
    <AssemblyName>Microi.Core</AssemblyName>
    <StartupObject>DraftTests.Program</StartupObject>
    <EnableDefaultCompileItems>false</EnableDefaultCompileItems>
    <GenerateAssemblyInfo>false</GenerateAssemblyInfo>
    <LangVersion>__LANGUAGE_VERSION__</LangVersion>
    <IsPackable>false</IsPackable>
    <GeneratePackageOnBuild>false</GeneratePackageOnBuild>
    <UseSharedCompilation>false</UseSharedCompilation>
  </PropertyGroup>
  <ItemGroup>
__ITEMS__
  </ItemGroup>
</Project>
'@
$project = Join-Path $runRoot 'RuntimeTests.csproj'
[IO.File]::WriteAllText($project, $xml.Replace('__ITEMS__', ($items -join "`n")).Replace('__LANGUAGE_VERSION__', $LanguageVersion), [Text.UTF8Encoding]::new($false))
$manifest = @($sources.GetEnumerator() | Sort-Object Key | ForEach-Object {
    [ordered]@{ File=$_.Key; Sha256=(Get-FileHash -LiteralPath $_.Value -Algorithm SHA256).Hash.ToLowerInvariant() }
})
$receipt = [ordered]@{
    Contract='NativeLargeAssetTransferRegression/1'; StartedAtUtc=[DateTimeOffset]::UtcNow.ToString('o')
    SourceRoot=$SourceRoot; OverlayRoot=$OverlayRoot; SourceFiles=$manifest
    FixtureHashes=@($fixtureFiles | ForEach-Object { [ordered]@{File=$_;Sha256=(Get-FileHash -LiteralPath (Join-Path $FixtureDirectory $_) -Algorithm SHA256).Hash.ToLowerInvariant()} })
    ProductionConnectionsAllowed=$false; BuildExitCode=$null; RuntimeExitCode=$null; InputsUnchanged=$false; Success=$false
}
try {
    & dotnet build $project --configuration Debug --nologo --verbosity quiet /m:1 /nodeReuse:false /p:GeneratePackageOnBuild=false 2>&1 | Tee-Object -FilePath (Join-Path $runRoot 'build.log')
    $receipt.BuildExitCode=$LASTEXITCODE
    if ($LASTEXITCODE -ne 0) { throw "Native runtime fixture build failed ($LASTEXITCODE)." }
    & dotnet (Join-Path $runRoot 'bin/Debug/net10.0/Microi.Core.dll') 2>&1 | Tee-Object -FilePath (Join-Path $runRoot 'runtime.log')
    $receipt.RuntimeExitCode=$LASTEXITCODE
    if ($LASTEXITCODE -ne 0) { throw "Native runtime regression failed ($LASTEXITCODE)." }
    foreach ($entry in $manifest) {
        if ((Get-FileHash -LiteralPath $sources[$entry.File] -Algorithm SHA256).Hash.ToLowerInvariant() -ne $entry.Sha256) {
            throw ('Source changed during regression: ' + $entry.File)
        }
    }
    foreach ($entry in $receipt.FixtureHashes) {
        if ((Get-FileHash -LiteralPath (Join-Path $FixtureDirectory $entry.File) -Algorithm SHA256).Hash.ToLowerInvariant() -ne $entry.Sha256) {
            throw ('Fixture changed during regression: ' + $entry.File)
        }
    }
    $receipt.InputsUnchanged=$true
    $receipt.Success=$true
} finally {
    $receipt.FinishedAtUtc=[DateTimeOffset]::UtcNow.ToString('o')
    $receipt | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $runRoot 'receipt.json') -Encoding utf8NoBOM
    Write-Host ('Native runtime evidence: ' + $runRoot)
}
