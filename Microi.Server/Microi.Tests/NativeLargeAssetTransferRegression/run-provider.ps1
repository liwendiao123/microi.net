[CmdletBinding()]
param(
 [string]$SourceRoot=(Join-Path $PSScriptRoot '../../..'),
 [Parameter(Mandatory=$true)][string]$CoreAssemblyPath,
 [string]$NetAssemblyPath='',
 [string]$OverlayRoot='',
 [string]$OutputDirectory=''
)
$ErrorActionPreference='Stop'
$SourceRoot=(Resolve-Path -LiteralPath $SourceRoot).Path
$CoreAssemblyPath=(Resolve-Path -LiteralPath $CoreAssemblyPath).Path
if(-not $NetAssemblyPath){$NetAssemblyPath=Join-Path $SourceRoot 'Microi.Server/Microi.net/bin/Release/netstandard2.1/Microi.net.dll'}
$NetAssemblyPath=(Resolve-Path -LiteralPath $NetAssemblyPath).Path
if($OverlayRoot){$OverlayRoot=(Resolve-Path -LiteralPath $OverlayRoot).Path}
if(-not $OutputDirectory){$OutputDirectory=Join-Path $SourceRoot '.tmp/native-large-resource-provider-regression'}
$run=Join-Path $OutputDirectory ([Guid]::NewGuid().ToString('N'));[void](New-Item -ItemType Directory -Path $run)
$hdfsRoot=Join-Path $SourceRoot 'Microi.Server/Microi.HDFS'
$sources=[Collections.Generic.Dictionary[string,string]]::new([StringComparer]::OrdinalIgnoreCase)
foreach($root in @($hdfsRoot)+$(if($OverlayRoot){@(Join-Path $OverlayRoot 'Microi.Server/Microi.HDFS')}else{@()})){
 foreach($f in Get-ChildItem -LiteralPath $root -Filter '*.cs' -Recurse -File){$rel=[IO.Path]::GetRelativePath($root,$f.FullName).Replace('\','/');if($rel -notmatch '(^|/)(bin|obj)/'){$sources[$rel]=$f.FullName}}
}
$packages=[Collections.Generic.Dictionary[string,string]]::new([StringComparer]::OrdinalIgnoreCase)
$projects=@('Microi.Core/Microi.Core.csproj','Dos.Common/Dos.Common.csproj','Dos.ORM/Dos.ORM.csproj','Microi.HDFS/Microi.HDFS.csproj' | ForEach-Object{Join-Path (Join-Path $SourceRoot 'Microi.Server') $_})
foreach($path in $projects){[xml]$xml=Get-Content -LiteralPath $path -Raw;foreach($p in $xml.Project.ItemGroup.PackageReference){if($p -and $p.Include -notin @('Microi.Core','Microi.net','Dos.Common','Dos.ORM')){$packages[$p.Include]=$p.OuterXml}}}
[xml]$crypto=$packages['System.Security.Cryptography.Xml'];[xml]$pkcs=$packages['System.Security.Cryptography.Pkcs'];if([version]$crypto.PackageReference.Version -gt [version]$pkcs.PackageReference.Version){$packages['System.Security.Cryptography.Pkcs']='<PackageReference Include="System.Security.Cryptography.Pkcs" Version="'+$crypto.PackageReference.Version+'" />'}
function Escape-Xml([string]$s){[Security.SecurityElement]::Escape($s)}
$items=[Collections.Generic.List[string]]::new();foreach($k in $packages.Keys|Sort-Object){$items.Add($packages[$k])}
$binary=@($CoreAssemblyPath,$NetAssemblyPath)+@('Dos.Common.dll','Dos.ORM.dll'|ForEach-Object{Join-Path (Split-Path $CoreAssemblyPath) $_})
foreach($dll in $binary){if(-not(Test-Path -LiteralPath $dll -PathType Leaf)){throw "Missing compiled prerequisite: $dll"};$items.Add('<Reference Include="'+[IO.Path]::GetFileNameWithoutExtension($dll)+'"><HintPath>'+(Escape-Xml $dll)+'</HintPath></Reference>')}
foreach($path in $sources.Values|Sort-Object){$items.Add('<Compile Include="'+(Escape-Xml $path)+'" />')}
$fixture=Join-Path $PSScriptRoot 'provider/ProviderTests.cs.fixture';$items.Add('<Compile Include="'+(Escape-Xml $fixture)+'" />')
$project=Join-Path $run 'ProviderTests.csproj'
[IO.File]::WriteAllText($project,'<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net10.0</TargetFramework><OutputType>Exe</OutputType><AssemblyName>Microi.HDFS</AssemblyName><EnableDefaultCompileItems>false</EnableDefaultCompileItems><GenerateAssemblyInfo>false</GenerateAssemblyInfo><NuGetAudit>false</NuGetAudit><UseSharedCompilation>false</UseSharedCompilation><IsPackable>false</IsPackable></PropertyGroup><ItemGroup>'+($items -join "`n")+'</ItemGroup></Project>')
$config=Join-Path $run 'NuGet.Config';[IO.File]::WriteAllText($config,'<configuration><packageSources><clear /></packageSources></configuration>')
$inputPaths=@($sources.Values)+$projects+$binary+@($fixture,$PSCommandPath)
$receipt=[ordered]@{Contract='NativeLargeAssetProviderWireRegression/1';StartedAtUtc=[DateTimeOffset]::UtcNow.ToString('o');SourceRoot=$SourceRoot;OverlayRoot=$OverlayRoot;ProductionNetworkAllowed=$false;Transport='Controlled HttpMessageHandler; real MicroiHDFSMinIO multipart methods';Inputs=@($inputPaths|Sort-Object -Unique|ForEach-Object{[ordered]@{Path=$_;Sha256=(Get-FileHash -LiteralPath $_ -Algorithm SHA256).Hash.ToLowerInvariant()}});BuildExitCode=$null;RuntimeExitCode=$null;InputsUnchanged=$false;Success=$false}
try{
 & dotnet build $project --configfile $config --nologo --verbosity quiet /m:1 /nodeReuse:false /p:GeneratePackageOnBuild=false 2>&1|Tee-Object -FilePath (Join-Path $run 'build.log');$receipt.BuildExitCode=$LASTEXITCODE;if($LASTEXITCODE -ne 0){throw 'Provider build failed'}
 & dotnet (Join-Path $run 'bin/Debug/net10.0/Microi.HDFS.dll') 2>&1|Tee-Object -FilePath (Join-Path $run 'runtime.log');$receipt.RuntimeExitCode=$LASTEXITCODE;if($LASTEXITCODE -ne 0){throw 'Provider regression failed'}
 $match=[regex]::Match([IO.File]::ReadAllText((Join-Path $run 'runtime.log')),'ACTUAL_PROVIDER_CHECKS_PASSED=(\d+)');if(-not $match.Success){throw 'Missing provider assertion count'};$receipt.PassedAssertions=[int]$match.Groups[1].Value
 foreach($i in $receipt.Inputs){if((Get-FileHash -LiteralPath $i.Path -Algorithm SHA256).Hash.ToLowerInvariant() -ne $i.Sha256){throw ('Input changed: '+$i.Path)}}
 $receipt.InputsUnchanged=$true;$receipt.Success=$true;$receipt.AssemblySha256=(Get-FileHash -LiteralPath (Join-Path $run 'bin/Debug/net10.0/Microi.HDFS.dll') -Algorithm SHA256).Hash.ToLowerInvariant()
}finally{$receipt.FinishedAtUtc=[DateTimeOffset]::UtcNow.ToString('o');$receipt|ConvertTo-Json -Depth 8|Set-Content -LiteralPath (Join-Path $run 'receipt.json') -Encoding utf8NoBOM;Write-Host ('Provider evidence: '+$run)}
