#requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][uri]$Server,
    [Parameter(Mandatory)][ValidatePattern('^[a-zA-Z]\w*(\.[a-zA-Z]\w*)+$')][string]$PackageName,
    [Parameter(Mandatory)][string]$AppName,
    [Parameter(Mandatory)][string]$Logo,
    [Parameter(Mandatory)][ValidatePattern('^v?\d+\.\d+\.\d+$')][string]$Version,
    [Parameter(Mandatory)][ValidateRange(1,2100000000)][int]$VersionCode,
    [Parameter(Mandatory)][string]$PreviousApk,
    [Parameter(Mandatory)][string]$OutputDirectory,
    [string]$HBuilderX = 'D:\GreenSoft\HBuilderX',
    [string]$D8Jar,
    [string]$Aapt2,
    [switch]$PrepareOnly
)
$ErrorActionPreference = 'Stop'
if ($Server.Scheme -ne 'https' -or $Server.UserInfo -or $Server.PathAndQuery -ne '/' -or $Server.Fragment) {
    throw '请提供 HTTPS 站点根地址'
}
$cli = Join-Path $HBuilderX 'cli.exe'
$jdk = Join-Path $HBuilderX 'plugins/amazon-corretto/bin'
$signer = Join-Path $HBuilderX 'plugins/app-safe-pack/apksigner.jar'
$gradle = Join-Path $env:USERPROFILE '.gradle/caches'
if (!$D8Jar) {
    $D8Jar = Get-ChildItem "$gradle/modules-2/files-2.1/com.android.tools.build/builder/*/*/builder-*.jar" |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1 -ExpandProperty FullName
}
if (!$Aapt2) {
    $Aapt2 = Get-ChildItem "$gradle/*/transforms/*/transformed/aapt2-*-windows/aapt2.exe" |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1 -ExpandProperty FullName
}
foreach ($tool in @($cli, "$jdk/java.exe", "$jdk/javac.exe", $signer, $D8Jar, $Aapt2, $PreviousApk, $Logo)) {
    if (!$tool -or !(Test-Path -LiteralPath $tool -PathType Leaf)) { throw "缺少 HBuilderX、D8、aapt2、原包或图标，请核对路径 $tool" }
}
function Get-AndroidPackageInfo([string]$File) {
    $badging = & $Aapt2 dump badging $File
    if ($LASTEXITCODE -or $badging[0] -notmatch "^package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'") { throw '读取 Android 清单失败' }
    $meta = @{Package=$Matches[1]; Code=[int]$Matches[2]; Version=$Matches[3]}
    $meta.Icons = @{}
    foreach ($row in $badging) {
        if ($row -match "^application-icon-(240|320|480|640):'([^']+)'") {
            $meta.Icons[$Matches[1]] = $Matches[2]
        }
    }
    $verify = & "$jdk/java.exe" -jar $signer verify --print-certs $File
    $signatures = [regex]::Matches(($verify -join "`n"), 'certificate SHA-256 digest: ([a-fA-F0-9]{64})')
    if ($LASTEXITCODE -or $signatures.Count -ne 1) { throw '请核对 APK 签名和签名证书数量' }
    $meta.Certificate = $signatures[0].Groups[1].Value
    return $meta
}
function Assert-HBuilderResult([string[]]$Lines, [int]$ExitCode) {
    # 先剥离时分秒，避免把时间当作错误码，或把 dcloud_error.html 等正常资源名当作失败。
    $messages = $Lines -replace '^\s*(?:\d{1,2}:\d{2}:\d{2}(?:\.\d+)?\s+)?', ''
    if ($messages -match 'user not login|登录过期|未登录') { throw '请在 HBuilderX 登录原 DCloud 账号，然后重试打包' }
    if ($messages -match '未检测到已打开的HBuilder|connection closed unexpectedly') {
        throw 'HBuilderX 连接中断。已提交的任务可能仍在云端排队，请先查看云打包状态。'
    }
    if ($ExitCode -ne 0 -or $messages -match '^(?:制作结果|打包结果)\s*[:：]\s*(?:失败|fail|error)' -or
        $messages -match '^(?:失败|打包失败|error\b|fail(?:ed|ure)?\b|\[error\])' -or
        $messages -match '^[1-9]\d*:(?!\d\d:).*(?:失败|\berror\b|\bfail(?:ed|ure)?\b)') {
        throw 'HBuilderX 命令失败'
    }
}
function Assert-AndroidQueueAvailable([string[]]$Lines) {
    # 重新打开 HBuilderX 后，之前的云任务可能仍在运行。只看 Android 任务状态行，避免重复提交。
    if ($Lines -match '类型[:：]\s*Android.*(?:准备打包|队列中|排队中|打包中|正在(?:云端)?打包|正在本地生成安装包)') {
        throw '此应用已有 Android 云打包任务，请在 HBuilderX 查看云打包状态。'
    }
}
function Invoke-HBuilderAction {
    # 云打包可能返回临时下载地址，终端只展示状态。
    $lines = & $cli @args 2>&1 | ForEach-Object {
        $line = [string]$_
        if ($line -notmatch '(?i)password|certPass|token|@') { Write-Host ($line -replace 'https?://\S+','[下载地址]') }
        $line
    }
    Assert-HBuilderResult $lines $LASTEXITCODE
    return $lines
}
function Test-AndroidIcon($Entry, [string]$ExpectedPath) {
    if (!$Entry) { return $false }
    # aapt2 会重新压缩 PNG，核对解码后的图标，避免把旧 Logo 的同版包复用给客户。
    $stream = $Entry.Open()
    $expected = $null
    $actual = $null
    try {
        $expected = [Drawing.Bitmap]::new($ExpectedPath)
        $actual = [Drawing.Bitmap]::new($stream)
        if ($actual.Width -ne $expected.Width -or $actual.Height -ne $expected.Height) { return $false }
        for ($y = 0; $y -lt $actual.Height; $y++) {
            for ($x = 0; $x -lt $actual.Width; $x++) {
                if ($actual.GetPixel($x, $y).ToArgb() -ne $expected.GetPixel($x, $y).ToArgb()) { return $false }
            }
        }
        return $true
    } finally {
        if ($actual) { $actual.Dispose() }
        if ($expected) { $expected.Dispose() }
        $stream.Dispose()
    }
}
$old = Get-AndroidPackageInfo $PreviousApk
if ($PackageName -cne $old.Package -or $VersionCode -le $old.Code) { throw '包名与原包不同或版本码没有递增' }
$OutputDirectory = [IO.Path]::GetFullPath($OutputDirectory)
$output = Join-Path $OutputDirectory "$AppName.$Version.apk"
$existing = Test-Path -LiteralPath $output -PathType Leaf
$androidJar = Join-Path $PSScriptRoot 'unpackage/cache/android-4.1.1.4.jar'
if (!(Test-Path -LiteralPath $androidJar)) {
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($androidJar)) | Out-Null
    Invoke-WebRequest -Uri 'https://repo.maven.apache.org/maven2/com/google/android/android/4.1.1.4/android-4.1.1.4.jar' -OutFile $androidJar
}
if ((Get-FileHash -LiteralPath $androidJar).Hash -ne '84072541CBB711EFF89F7277100FF854929A446DBA7CEB1B195C340E0B4FD3CB') { throw 'Android 编译依赖摘要不一致' }
$id = 'microi-apk-' + [Guid]::NewGuid().ToString('N')
$work = (New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) $id)).FullName
$stage = Join-Path $work 'app'
$icons = Join-Path $stage 'unpackage/res/icons'
$imported = $false
try {
    [IO.Directory]::CreateDirectory($icons) | Out-Null
    $manifest = Get-Content -LiteralPath "$PSScriptRoot/manifest.json" -Encoding utf8 -Raw | ConvertFrom-Json
    # 提前注入会把原生脚本拼进远程 ES 模块。提交云任务前和回读签名包时都核对加载时机。
    if ($manifest.plus.launchwebview.plusrequire -cne 'normal') { throw '5+ 启动窗口必须使用 normal 独立加载原生脚本' }
    $manifest.name = $AppName
    $manifest.version.name = $Version
    $manifest.version.code = $VersionCode
    $manifest | ConvertTo-Json -Depth 30 | Set-Content -LiteralPath "$stage/manifest.json" -Encoding utf8NoBOM
    $html = Get-Content -LiteralPath "$PSScriptRoot/index.html" -Raw -Encoding utf8
    $html = $html -replace "var MICROI_SERVER_URL = '[^']*';", "var MICROI_SERVER_URL = '$($Server.AbsoluteUri)';"
    $html = $html.Replace('printerBridge: false','printerBridge: true')
    if (!$html.Contains("var MICROI_SERVER_URL = '$($Server.AbsoluteUri)';") -or !$html.Contains('printerBridge: true')) { throw '启动页模板不匹配' }
    $html | Set-Content -LiteralPath "$stage/index.html" -Encoding utf8NoBOM

    # 同一份响应式样式也能作用于尚未升级的在线首页。域名固定为打包时核对的站点。
    $style = Get-Content -LiteralPath "$PSScriptRoot/../Microi.Client/src/views/page-engine/engine/components/form-designer/widget/ai-home-mobile.css" -Encoding utf8 -Raw
    $bridge = Get-Content -LiteralPath "$PSScriptRoot/printer-bridge.js" -Encoding utf8 -Raw
    $bridge = $bridge.Replace('__MICROI_APP_ID__',$manifest.id).Replace('__MICROI_APP_ORIGIN__',$Server.GetLeftPart([UriPartial]::Authority))
    $bridge = $bridge.Replace('/* HOME_CSS */ ""', ($style | ConvertTo-Json -Compress))
    $bridge | Set-Content -LiteralPath "$stage/printer-bridge.js" -Encoding utf8NoBOM
    & "$jdk/javac.exe" -encoding UTF-8 --release 8 -classpath $androidJar -d $work "$PSScriptRoot/android/PrinterChannel.java"
    if ($LASTEXITCODE) { throw '编译蓝牙工作线程失败' }
    $inputs = Get-ChildItem -LiteralPath "$work/net" -Recurse -Filter '*.class' | Select-Object -ExpandProperty FullName
    & "$jdk/java.exe" -Xmx512m -cp $D8Jar com.android.tools.r8.D8 --min-api 26 --output $work $inputs
    if ($LASTEXITCODE) { throw '编译 Android 字节码失败' }
    Copy-Item -LiteralPath "$work/classes.dex" -Destination "$stage/printer.dex"
    Add-Type -AssemblyName System.Drawing
    $image = [Drawing.Image]::FromFile((Resolve-Path -LiteralPath $Logo).Path)
    try {
        foreach ($size in @(72,96,144,192)) {
            $bitmap = [Drawing.Bitmap]::new($size,$size)
            $graphics = [Drawing.Graphics]::FromImage($bitmap)
            try {
                $graphics.Clear([Drawing.Color]::White)
                $graphics.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
                $scale = $size * 0.90 / [Math]::Max($image.Width,$image.Height)
                $width = [int]($scale * $image.Width)
                $height = [int]($scale * $image.Height)
                $graphics.DrawImage($image, [int](($size-$width)/2), [int](($size-$height)/2), $width, $height)
                $bitmap.Save("$icons/${size}x${size}.png",[Drawing.Imaging.ImageFormat]::Png)
            } finally { $graphics.Dispose(); $bitmap.Dispose() }
        }
    } finally { $image.Dispose() }
    if ($PrepareOnly) {
        [IO.Directory]::CreateDirectory($OutputDirectory) | Out-Null
        $zipPath = Join-Path $OutputDirectory "$AppName.$Version.HBuilderX.zip"
        [IO.Compression.ZipFile]::CreateFromDirectory($stage, $zipPath)
        Get-FileHash -LiteralPath $zipPath
        return
    }

    # 同版重复执行先按本次源码核对现有成品。只有新版本才提交云任务。
    $apk = $output
    if (!$existing) {
        $null = Invoke-HBuilderAction open
        $null = Invoke-HBuilderAction project open --path $stage
        $imported = $true
        $status = Invoke-HBuilderAction pack status --project $stage
        Assert-AndroidQueueAvailable $status
        $log = Invoke-HBuilderAction pack --project $stage --platform android --android.packagename $PackageName `
            --android.androidpacktype 3 --safemode true --iscustom false --splashads false --rpads false --unimpads false
        # 中断恢复时目录里可能还有只含 manifest 的原生包，优先取本轮合成的成品并逐项校验。
        $apk = Get-ChildItem -LiteralPath "$stage/unpackage/release" -Recurse -File -Filter '*.apk' -ErrorAction SilentlyContinue |
            Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1 -ExpandProperty FullName
        if (!$apk -and ($log -join "`n") -match '(https://[\w.-]+\.dcloud\.(?:net\.cn|io)/[^\s]+?\.apk(?:\?[^\s]*)?)') {
            $apk = Join-Path $work 'release.apk'
            Invoke-WebRequest -Uri $Matches[1] -OutFile $apk -TimeoutSec 180
        }
    }
    if (!$apk) { throw 'HBuilderX 未返回可校验的 APK' }
    $built = Get-AndroidPackageInfo $apk
    if ($built.Certificate -ne $old.Certificate -or $built.Package -cne $PackageName -or $built.Code -ne $VersionCode -or $built.Version -cne $Version) {
        throw '签名、应用标识或版本不符，无法覆盖升级'
    }
    $zip = [IO.Compression.ZipFile]::OpenRead($apk)
    try {
        $runtime = $zip.GetEntry("assets/apps/$($manifest.id)/www/manifest.json")
        if (!$runtime) { throw 'APK 缺少运行清单' }
        $reader = [IO.StreamReader]::new($runtime.Open())
        try { $config = $reader.ReadToEnd() | ConvertFrom-Json } finally { $reader.Dispose() }
        if ($config.plus.launchwebview.plusrequire -cne $manifest.plus.launchwebview.plusrequire) {
            throw '签名包内的 5+ 脚本注入时机与工程不一致'
        }
        if ($config.id -cne $manifest.id -or $config.name -cne $AppName -or $config.launch_path -cne $manifest.launch_path -or
            $config.version.code -ne $VersionCode -or $config.version.name -cne $Version -or
            (Compare-Object $manifest.permissions.PSObject.Properties.Name $config.permissions.PSObject.Properties.Name)) {
            throw 'APK 的应用标识、版本、入口或模块清单与工程不一致'
        }
        foreach ($density in @('240','320','480','640')) {
            $size = [int]$density * 48 / 160
            if (!(Test-AndroidIcon $zip.GetEntry($built.Icons[$density]) "$icons/${size}x${size}.png")) {
                throw "APK 的 ${size}px 图标与本次 Logo 不一致"
            }
        }
        foreach ($file in @('index.html','printer-bridge.js','printer.dex')) {
            $entry = $zip.GetEntry("assets/apps/$($manifest.id)/www/$file")
            if (!$entry) { throw "缺少 $file" }
            $stream = $entry.Open()
            try {
                if ((Get-FileHash -InputStream $stream).Hash -ne (Get-FileHash -LiteralPath "$stage/$file").Hash) { throw "APK 内 $file 摘要不符" }
            } finally { $stream.Dispose() }
        }
    } finally { $zip.Dispose() }
    [IO.Directory]::CreateDirectory($OutputDirectory) | Out-Null
    if (!$existing) { [IO.File]::Copy($apk,$output,$false) }
    else { Write-Host '同版 APK 已核验，复用已有签名安装包' }
    Get-FileHash -LiteralPath $output
} finally {
    if ($imported) {
        try { $null = Invoke-HBuilderAction project close --path $stage }
        catch { Write-Warning "请核对 HBuilderX 临时项目是否关闭 $stage" }
    }
    $resolved = (Resolve-Path -LiteralPath $work).Path
    if ($resolved -ceq (Join-Path ([IO.Path]::GetTempPath()) $id) -and
        !(Get-Item -LiteralPath $resolved).LinkType -and
        !(Get-ChildItem -LiteralPath $resolved -Recurse -Force -Attributes ReparsePoint)) {
        Remove-Item -LiteralPath $resolved -Recurse -ErrorAction Stop
    }
}
