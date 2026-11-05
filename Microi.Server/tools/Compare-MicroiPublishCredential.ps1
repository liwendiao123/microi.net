param([Parameter(Mandatory)][string]$OldSnapshot,[Parameter(Mandatory)][string]$CurrentConfig,[Parameter(Mandatory)][string]$Entropy)
$ErrorActionPreference='Stop'
$failure='invalid-credential-proof'
$oldBytes=$null
try {
    $failure='dpapi-unprotect'
    Add-Type -AssemblyName System.Security.Cryptography.ProtectedData
    $oldBytes=[Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($OldSnapshot),[Text.Encoding]::UTF8.GetBytes($Entropy),[Security.Cryptography.DataProtectionScope]::CurrentUser)
    $newBytes=[IO.File]::ReadAllBytes($CurrentConfig)
    function HashBytes([byte[]]$Bytes) { [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($Bytes)).ToLowerInvariant() }
    function ParseObject([byte[]]$Bytes) {
        $text=[Text.UTF8Encoding]::new($false,$true).GetString($Bytes).TrimStart([char]0xfeff)
        $doc=[System.Text.Json.JsonDocument]::Parse($text)
        if($doc.RootElement.ValueKind -ne [System.Text.Json.JsonValueKind]::Object){throw 'not-object'}
        $map=[Collections.Generic.Dictionary[string,string]]::new([StringComparer]::Ordinal)
        foreach($p in $doc.RootElement.EnumerateObject()){
            if($map.ContainsKey($p.Name)){throw 'duplicate-key'}
            # Existing publisher configuration values are scalar strings. Refuse
            # nested or ambiguous future structures instead of widening rotation.
            if($p.Value.ValueKind -ne [System.Text.Json.JsonValueKind]::String){throw 'non-string-config'}
            $map.Add($p.Name,$p.Value.GetString())
        }
        $doc.Dispose()
        return ,$map
    }
    $failure='old-json'
    $old=ParseObject $oldBytes
    $failure='new-json'
    $new=ParseObject $newBytes
    $failure='non-credential-comparison'
    if(-not $old.ContainsKey('ApiKey') -or -not $new.ContainsKey('ApiKey')){throw 'missing-key'}
    if($old.Count -ne $new.Count){throw 'config-shape-changed'}
    foreach($name in $old.Keys){
        if(-not $new.ContainsKey($name)){throw 'config-shape-changed'}
        if($name -cne 'ApiKey' -and $old[$name] -cne $new[$name]){throw 'non-credential-change'}
    }
    if([string]::IsNullOrWhiteSpace($new['ApiKey']) -or $new['ApiKey'].Length -gt 4096 -or $new['ApiKey'] -match '\s|[\x00-\x1f\x7f]'){throw 'invalid-new-key'}
    $stable=[Collections.Generic.SortedDictionary[string,string]]::new([StringComparer]::Ordinal)
    foreach($name in $old.Keys){if($name -cne 'ApiKey'){$stable.Add($name,$old[$name])}}
    $failure='safe-fingerprint'
    $stableJson=[System.Text.Json.JsonSerializer]::Serialize($stable,$stable.GetType(),[System.Text.Json.JsonSerializerOptions]::new())
    [ordered]@{schema='microi.release.credential-comparison.v1';oldConfigSha256=(HashBytes $oldBytes);newConfigSha256=(HashBytes $newBytes);nonCredentialSha256=(HashBytes ([Text.Encoding]::UTF8.GetBytes($stableJson)));apiKeyChanged=($old['ApiKey'] -cne $new['ApiKey']);oldKeySha256=(HashBytes ([Text.Encoding]::UTF8.GetBytes($old['ApiKey'])));newKeySha256=(HashBytes ([Text.Encoding]::UTF8.GetBytes($new['ApiKey'])))}|ConvertTo-Json -Compress
} catch {
    [Console]::Error.WriteLine('Publish credential comparison refused; credential-proof-stage:'+$failure)
    exit 2
} finally {
    if($null -ne $oldBytes){[Array]::Clear($oldBytes,0,$oldBytes.Length)}
}
