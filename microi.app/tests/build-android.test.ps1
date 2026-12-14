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

Assert-HBuilderResult @(
    '22:09:26.311 I: Copying assets/data/dcloud_error.html',
    '22:09:26.312 I: Copying res/drawable/load_failed.png',
    '22:09:37.397 制作结果：Succeed.   安装包位置：app.apk'
) 0
foreach ($case in @(
    @{ Line = '20:12:55.336 user not login'; ExitCode = 0; Expected = '登录原 DCloud 账号' },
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
Write-Output 'HBuilderX 6 项打包输出回归通过'
