#requires -Version 7.0
$ErrorActionPreference = 'Stop'
# 只提取真实状态判断函数，离线验证 HBuilderX 输出，测试不会提交云打包或访问证书。
$file = Join-Path $PSScriptRoot '../build-android.ps1'
$errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($file, [ref]$null, [ref]$errors)
if ($errors) { throw $errors[0].Message }
$functionAst = $ast.Find({
    param($node)
    $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Assert-HBuilderResult'
}, $true)
. ([scriptblock]::Create($functionAst.Extent.Text))
$queueAst = $ast.Find({
    param($node)
    $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Assert-AndroidQueueAvailable'
}, $true)
. ([scriptblock]::Create($queueAst.Extent.Text))

Assert-HBuilderResult @(
    '22:09:26.311 I: Copying assets/data/dcloud_error.html',
    '22:09:26.312 I: Copying res/drawable/load_failed.png',
    '22:09:37.397 制作结果：Succeed.   安装包位置：app.apk'
) 0
foreach ($case in @(
    @{ Line = '20:12:55.336 user not login'; ExitCode = 0; Expected = '登录原 DCloud 账号' },
    @{ Line = 'connection closed unexpectedly'; ExitCode = 1; Expected = '查看云打包状态' },
    @{ Line = '未检测到已打开的HBuilder，请先执行 cli open 启动后再重试'; ExitCode = 1; Expected = 'HBuilderX 连接中断' },
    @{ Line = '22:10:09.400 制作结果：Failed.'; ExitCode = 0; Expected = '命令失败' },
    @{ Line = '22:10:09.400 [Error] invalid app'; ExitCode = 0; Expected = '命令失败' },
    @{ Line = '1001:资源生成失败'; ExitCode = 0; Expected = '命令失败' },
    @{ Line = '22:09:37.397 制作结果：Succeed.'; ExitCode = 1; Expected = '命令失败' }
)) {
    $failure = $null
    try { Assert-HBuilderResult @($case.Line) $case.ExitCode }
    catch { $failure = $_.Exception.Message }
    if (!$failure -or !$failure.Contains($case.Expected)) { throw "状态判断有误 $($case.Line)" }
}
Assert-AndroidQueueAvailable @('类型: Android云端证书  打包成功', '类型: iOS  队列中')
foreach ($state in @('准备打包','队列中','正在打包','正在云端打包','正在本地生成安装包')) {
    $failure = $null
    try { Assert-AndroidQueueAvailable @("23:26:44.461 时间: 2026-12-14 23:17:58 类型: Android云端证书    $state") }
    catch { $failure = $_.Exception.Message }
    if ($failure -notlike '*已有 Android 云打包任务*') { throw "未能识别 $state" }
}
Write-Output 'HBuilderX 14 项打包输出和排队状态回归通过'
