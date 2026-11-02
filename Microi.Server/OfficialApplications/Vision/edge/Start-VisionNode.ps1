param([Parameter(Mandatory=$true)][string]$ConfigPath,[switch]$ValidateOnly)
$ErrorActionPreference='Stop'
$config=Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
foreach($required in @('runtimeRoot','python','server','media','model','faceModels','directMl','signingKey','streams','ollamaExe','ollamaModels','gatewayExe','gatewayConfig','behaviorDigest')) {
    if(-not $config.$required) {throw "缺少节点配置：$required"}
}
foreach($file in @($config.python,$config.server,$config.model,$config.signingKey,$config.streams,$config.ollamaExe,$config.gatewayExe,$config.gatewayConfig)) {
    if(-not [IO.Path]::IsPathRooted($file) -or -not (Test-Path -LiteralPath $file -PathType Leaf)) {throw '节点文件不存在或不是绝对路径'}
}
if($ValidateOnly) {Write-Output 'Vision node configuration validated';return}
$logRoot=Join-Path $config.runtimeRoot 'private/logs'
New-Item -ItemType Directory -Path $logRoot -ErrorAction SilentlyContinue | Out-Null
function Quote-Arg([string]$value) {if($value -match '[\r\n"]') {throw '节点参数包含非法字符'};return '"'+$value.TrimEnd('\')+'"'}
function Start-Owned([string]$name,[string]$executable,[string[]]$arguments,[int]$port,[string]$marker) {
    $processExecutable=if($name -eq 'edge') {(& $config.python -c 'import sys; print(sys._base_executable)').Trim()} else {$executable}
    $listener=Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if($listener) {
        $existing=Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)"
        if($existing.ExecutablePath -ne $processExecutable -or -not $existing.CommandLine.Contains($marker)) {throw "端口 $port 被其它进程占用，保持其原样"}
        return [int]$existing.ProcessId
    }
    # 只启动本配置登记的原生节点，不触碰共享61500/61501及其它用户浏览器。
    $quoted=($arguments | ForEach-Object {Quote-Arg $_}) -join ' '
    $process=Start-Process -FilePath $executable -ArgumentList $quoted -WorkingDirectory $config.runtimeRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $logRoot "$name-out.log") -RedirectStandardError (Join-Path $logRoot "$name-error.log")
    # Windows venv可能有重定向启动器；以真正监听端口的已核验子进程记录PID。
    for($attempt=0;$attempt -lt 40;$attempt++) {
        Start-Sleep -Milliseconds 500
        $bound=Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
        if($bound) {
            $owner=Get-CimInstance Win32_Process -Filter "ProcessId=$($bound.OwningProcess)"
            if($owner.ExecutablePath -ne $processExecutable -or -not $owner.CommandLine.Contains($marker)) {throw '节点启动期间端口被其它进程占用'}
            return [int]$owner.ProcessId
        }
        if($process.HasExited) {throw "节点 $name 启动失败，请查看私有日志"}
    }
    throw "节点 $name 启动超时，请查看私有日志"
}
$oldPythonPath=$env:PYTHONPATH;$oldOllamaHost=$env:OLLAMA_HOST;$oldOllamaModels=$env:OLLAMA_MODELS;$oldCloud=$env:OLLAMA_NO_CLOUD
try {
    $env:OLLAMA_HOST='127.0.0.1:61504';$env:OLLAMA_MODELS=$config.ollamaModels;$env:OLLAMA_NO_CLOUD='true'
    $ollamaPid=Start-Owned 'ollama' $config.ollamaExe @('serve') 61504 $config.ollamaExe
    $gatewayPid=Start-Owned 'gateway' $config.gatewayExe @($config.gatewayConfig) 61505 $config.gatewayConfig
    $env:PYTHONPATH=$config.directMl
    $arguments=@('-B',$config.server,'--data',$config.media,'--model',$config.model,'--face-models',$config.faceModels,'--provider','directml','--encoder','nvenc','--api',$config.api,'--tenant',$config.tenant,'--signing-key-file',$config.signingKey,'--streams',$config.streams,'--ollama','http://127.0.0.1:61504','--behavior-model','qwen3-vl:4b','--behavior-digest',$config.behaviorDigest)
    foreach($origin in $config.origins) {$arguments+=@('--origin',$origin)}
    if($config.imports) {$arguments+=@('--imports',$config.imports)}
    $edgePid=Start-Owned 'edge' $config.python $arguments 61502 $config.server
    @{edge=$edgePid;ollama=$ollamaPid;gateway=$gatewayPid;startedAt=[DateTime]::UtcNow.ToString('o');serverSha256=(Get-FileHash -LiteralPath $config.server -Algorithm SHA256).Hash.ToLowerInvariant()} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $config.runtimeRoot 'private/processes.json')
    Write-Output 'Vision node processes started; health must be verified at 127.0.0.1:61502/health.'
} finally {$env:PYTHONPATH=$oldPythonPath;$env:OLLAMA_HOST=$oldOllamaHost;$env:OLLAMA_MODELS=$oldOllamaModels;$env:OLLAMA_NO_CLOUD=$oldCloud}
