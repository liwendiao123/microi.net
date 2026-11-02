param([Parameter(Mandatory=$true)][string]$ConfigPath)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Security
$node=Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
$privateDirectory=[IO.Path]::GetFullPath((Join-Path $node.runtimeRoot 'private'))
if(-not [IO.Path]::IsPathRooted($node.runtimeRoot) -or -not (Test-Path -LiteralPath $privateDirectory -PathType Container)){throw 'Invalid registered private directory'}
if((Get-Item -LiteralPath $privateDirectory).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Private directory must not be a link'}
$target=Join-Path $privateDirectory 'relay.key.dpapi'
if(Test-Path -LiteralPath $target){throw 'Protected credential already exists. Keep it unchanged; rotate deliberately after revoking the old key.'}
# 密钥不通过命令行参数、日志或源码传递；只在当前安装用户内存中短暂解开再由DPAPI保护。
$secure=Read-Host 'Paste the restricted node access key (hidden)' -AsSecureString
$pointer=[Runtime.InteropServices.Marshal]::SecureStringToGlobalAllocUnicode($secure)
$plainBytes=$null
try{
    $plain=[Runtime.InteropServices.Marshal]::PtrToStringUni($pointer)
    if($plain.Length -lt 32 -or $plain.Length -gt 500 -or $plain -match '[\r\n]'){throw 'Invalid access key'}
    $plainBytes=[Text.Encoding]::UTF8.GetBytes($plain)
    $protected=[Security.Cryptography.ProtectedData]::Protect($plainBytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
    [IO.File]::WriteAllText($target,[Convert]::ToBase64String($protected))
    Write-Output 'Node credential protected with CurrentUser DPAPI. Restart only the registered vision node.'
}finally{
    if($plainBytes){[Array]::Clear($plainBytes,0,$plainBytes.Length)}
    $plain=$null;$secure.Dispose();[Runtime.InteropServices.Marshal]::ZeroFreeGlobalAllocUnicode($pointer)
}
