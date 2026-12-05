/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 官方应用：系统日志/监控。Managed；官方升级恢复代码，个性化使用独立租户接口。
 * ApiEngineKey: mci-cdn-chromium-redirect | Version: v1.1.4 | StopHttp: 1
 * 三条各自固定 Chromium 302，使用现有 CDN 操作表及同一域名租约。
 * 未知写入只回读；不调用复制、Pin、Enable、Ready 或文件正文。
 */
var chromiumAuthorities = {"win64":{"Contract":"ChromiumThreeOriginBinding/1","Platform":"win64","Tenant":"itdos","ObjectKey":"openclaw/chromium/chrome-win64-137.0.7151.68.zip","PublicBucket":"itdos","PrimaryBase":"https://file.microi.net","BackupOrigin":"https://hub.microi.net:1120","FallbackUrl":"https://itdos.oss-cn-beijing.aliyuncs.com/openclaw/chromium/chrome-win64-137.0.7151.68.zip","Size":171282620,"VerifiedSha256":"40ccb53159d456af05658abbea3ca351c054223141540b13adfa28cd7ff8e08c","SourceRevision":"ee6fa3a8e7f31cf2cc9b620cc320e63d52ff865466438743c6d88be54f1519d7","TargetConfigHash":"d1875e1fe01c3337f78bb5b73e96d90dcb5798cd49938d2afa77277a96f35e78","PrimaryRulesHash":"54380e5af9cabb0c59ffc872f17c6965bedd38928d450eb9f4c0f026448f9e41","OriginRulesHash":"eb2a0f49298bb49502d804c3fb3dc37d1a85afe34fc57af34a0dd5c282083b53","EvidenceSha256":"f57c1359aa123848d90d03e03d2653b7236955ef57d276a249a46bfba4cfadc0"},"mac-x64":{"Contract":"ChromiumThreeOriginBinding/1","Platform":"mac-x64","Tenant":"itdos","ObjectKey":"openclaw/chromium/chrome-mac-x64-137.0.7151.68.zip","PublicBucket":"itdos","PrimaryBase":"https://file.microi.net","BackupOrigin":"https://hub.microi.net:1120","FallbackUrl":"https://itdos.oss-cn-beijing.aliyuncs.com/openclaw/chromium/chrome-mac-x64-137.0.7151.68.zip","Size":168808521,"VerifiedSha256":"d15327182bee2493286f5f0c526ab6efb7888944d6714ffba5b67997e6c1af93","SourceRevision":"253acd73ecaf6b393e90aecde1542cbf9127bf91ec9ec6662f55e1481d78b33b","TargetConfigHash":"d1875e1fe01c3337f78bb5b73e96d90dcb5798cd49938d2afa77277a96f35e78","PrimaryRulesHash":"54380e5af9cabb0c59ffc872f17c6965bedd38928d450eb9f4c0f026448f9e41","OriginRulesHash":"eb2a0f49298bb49502d804c3fb3dc37d1a85afe34fc57af34a0dd5c282083b53","EvidenceSha256":"f57c1359aa123848d90d03e03d2653b7236955ef57d276a249a46bfba4cfadc0"},"mac-arm64":{"Contract":"ChromiumThreeOriginBinding/1","Platform":"mac-arm64","Tenant":"itdos","ObjectKey":"openclaw/chromium/chrome-mac-arm64-137.0.7151.68.zip","PublicBucket":"itdos","PrimaryBase":"https://file.microi.net","BackupOrigin":"https://hub.microi.net:1120","FallbackUrl":"https://itdos.oss-cn-beijing.aliyuncs.com/openclaw/chromium/chrome-mac-arm64-137.0.7151.68.zip","Size":160323369,"VerifiedSha256":"12bf16b23bd593978eb0e67f094dec5b4f9b2de40645ffe2dcb52785ec0d05e2","SourceRevision":"1322cadfaad81fb1c1c69f2679daf793643e965cbadd3ae597eb54b063c18639","TargetConfigHash":"d1875e1fe01c3337f78bb5b73e96d90dcb5798cd49938d2afa77277a96f35e78","PrimaryRulesHash":"54380e5af9cabb0c59ffc872f17c6965bedd38928d450eb9f4c0f026448f9e41","OriginRulesHash":"eb2a0f49298bb49502d804c3fb3dc37d1a85afe34fc57af34a0dd5c282083b53","EvidenceSha256":"f57c1359aa123848d90d03e03d2653b7236955ef57d276a249a46bfba4cfadc0"}}; // CHROMIUM_THREE_AUTHORITIES_BINDING_V1
var chromiumDefinitions = [{"Platform":"win64","FileName":"chrome-win64-137.0.7151.68.zip","Path":"/openclaw/chromium/chrome-win64-137.0.7151.68.zip","SelectorKey":"mci-file-resource-chromium-download","Sequence":"1"},{"Platform":"mac-x64","FileName":"chrome-mac-x64-137.0.7151.68.zip","Path":"/openclaw/chromium/chrome-mac-x64-137.0.7151.68.zip","SelectorKey":"mci-file-resource-chromium-download-mac-x64","Sequence":"2"},{"Platform":"mac-arm64","FileName":"chrome-mac-arm64-137.0.7151.68.zip","Path":"/openclaw/chromium/chrome-mac-arm64-137.0.7151.68.zip","SelectorKey":"mci-file-resource-chromium-download-mac-arm64","Sequence":"3"}];
// 只允许两个既有公开入口；回退固定为已独立验证的 OSS 公共源，禁止返回这些入口造成循环。
var chromiumDomain = 'file.microi.net';
function fixedDomain(value) { var d=value==null?'file.microi.net':String(value); if(['static.itdos.com','file.microi.net'].indexOf(d)<0) fail('ChromiumDomainDenied'); return d; }
function platform(value) { var p=value==null?'win64':String(value); if(!chromiumDefinitions.some(function(d){return d.Platform===p;})) fail('ChromiumPlatformDenied'); return p; }
var p = V8.Param || {}, tenant = String(V8.OsClient || ''), clock = function () { return Math.floor(Date.now() / 1000); };
function fail(code) { throw Error(code); }
function txt(v) { return v == null ? '' : String(v); }
function obj(v) { if (typeof v === 'string') { try { return JSON.parse(v); } catch (_) { return {}; } } return v || {}; }
function hash(v) { return String(V8.EncryptHelper.Sha256Hex(typeof v === 'string' ? v : JSON.stringify(v))).toLowerCase(); }
function id(v) { return hash(tenant + '|' + v).slice(0, 32); }
function one(key) { var r = V8.FormEngine.GetFormData('mci_cdn_operation', { Id: key, _Where: [['Tenant', '=', tenant]], _ReadPrimary: true }); if (r && r.Code === 2) return null; if (!r || r.Code !== 1 || !r.Data) fail('ChromiumOperationReadFailed'); return r.Data; }
function write(row, add) { row.Tenant = tenant; var r = add ? V8.FormEngine.AddFormData('mci_cdn_operation', row) : V8.FormEngine.UptFormData('mci_cdn_operation', row); if (!r || r.Code !== 1) fail('ChromiumOperationWriteFailed'); return one(row.Id); }
function cloud(action, args) { var q = { Action: action, Provider: 'aliyun', Domain: chromiumDomain }; Object.keys(args || {}).forEach(function (k) { q[k] = args[k]; }); var r = V8.ApiEngine.Run('mci-cdn-aliyun', q); if (!r || r.Code !== 1) fail('ChromiumCloudRequestFailed'); return r.Data; }
function snapshot(which) { var selected=platform(which), s = cloud('ChromiumRedirectRead',{Platform:selected}); if (!s || s.Protocol !== 'ChromiumThreeExactRedirectCloud/1' || s.Platform !== selected || s.ReadComplete !== true || s.Domain !== chromiumDomain || !/^[a-f0-9]{64}$/.test(txt(s.SnapshotHash)) || !/^[a-f0-9]{64}$/.test(txt(s.OtherRulesHash))) fail('ChromiumSnapshotInvalid'); return s; }
function authority(which) {
    var selected=platform(which), all=chromiumAuthorities, a=all && all[selected];
    if (tenant.toLowerCase() !== 'itdos' || !all || Object.keys(all).length !== 3 || !chromiumDefinitions.every(function(d){return !!all[d.Platform];}) || !a || a.Contract !== 'ChromiumThreeOriginBinding/1' || a.Platform !== selected || a.Tenant !== 'itdos' ||
        !(Number(a.Size) > 0 && Number(a.Size) <= 2147483648 && Math.floor(Number(a.Size)) === Number(a.Size)) || a.PrimaryBase !== 'https://file.microi.net' || a.BackupOrigin !== 'https://hub.microi.net:1120' ||
        a.FallbackUrl !== 'https://itdos.oss-cn-beijing.aliyuncs.com/' + a.ObjectKey ||
        !/^[a-f0-9]{64}$/.test(txt(a.OriginRulesHash)) || !/^[a-f0-9]{64}$/.test(txt(a.EvidenceSha256))) fail('ChromiumAuthorityNotBound');
    return a;
}
function ready(which) {
    var a = authority(which), r = V8.Method.GetPublicResourceBackupUrls({ ObjectKeys: [a.ObjectKey] }), d = r && r.Code === 1 && r.Data;
    var b = d && d.Binding, x = d && d.Routes && d.Routes.length === 1 && d.Routes[0];
    if (!b || d.Protocol !== 'GenericPublicResourceRoutes/1' || d.PrivateRoutingSupported !== false ||
        b.StorageOwnerTenant !== a.Tenant || b.PublicBucket !== a.PublicBucket || b.PrimaryBase !== a.PrimaryBase ||
        b.BackupOrigin !== a.BackupOrigin || b.TargetConfigHash !== a.TargetConfigHash || !x || x.ObjectKey !== a.ObjectKey ||
        x.UseBackup !== true || x.SourceRevision !== a.SourceRevision || x.VerifiedSha256 !== a.VerifiedSha256 ||
        x.VerifiedSize !== a.Size || x.TargetConfigHash !== a.TargetConfigHash || Number(x.ExpiresAtUtc) <= clock()) fail('ChromiumReplicaNotReady');
    // Independently execute the actual Managed selector before allowing a cloud write.
    var selected = V8.ApiEngine.Run(chromiumDefinitions.filter(function(d){return d.Platform===a.Platform;})[0].SelectorKey, {}), h = selected && selected.Code === 1 &&
        selected.DataAppend && selected.DataAppend.HttpResponse;
    if (!h || h.StatusCode !== 302 || !h.Headers || h.Headers.Location !== x.Url ||
        String(h.Headers['Cache-Control'] || '').indexOf('no-store') < 0) fail('ChromiumSelectorNotReady');
    return a;
}
function command(value) {
    var c = obj(value), allowed = ['Action', 'Provider', 'Domain', 'Platform', 'OriginalOperationId'];
    Object.keys(c).forEach(function (k) { if (allowed.indexOf(k) < 0) fail('ChromiumCommandArgumentDenied'); });
    if (['InstallChromiumRedirect', 'RemoveChromiumRedirect'].indexOf(c.Action) < 0 ||
        c.Provider !== undefined && c.Provider !== 'aliyun' || c.Domain !== undefined && ['static.itdos.com','file.microi.net'].indexOf(c.Domain) < 0) fail('ChromiumCommandScopeDenied');
    chromiumDomain = fixedDomain(c.Domain);
    var original = txt(c.OriginalOperationId);
    if (c.Action === 'RemoveChromiumRedirect' ? !/^[a-f0-9]{32}$/.test(original) : !!original) fail('ChromiumOriginalOperationRequired');
    return { Action: c.Action, Provider: 'aliyun', Domain: chromiumDomain, Platform:platform(c.Platform), OriginalOperationId: original };
}
function plan(c, s) {
    if (c.Action === 'InstallChromiumRedirect') {
        var a = ready(c.Platform);
        if (s.OtherRulesHash !== (chromiumDomain === 'file.microi.net' ? a.PrimaryRulesHash : a.OriginRulesHash) || s.BlockingReasons.length || s.OwnedRule) fail('ChromiumCloudBaselineNotSafe');
        return { Action: c.Action, BeforeHash: s.SnapshotHash, OtherRulesHash: s.OtherRulesHash,
            OriginalConfigId: '', AuthorityHash: hash(a), EvidenceSha256: a.EvidenceSha256 };
    }
    // Rollback remains possible even when replica/source binding is no longer valid.
    var original = one(c.OriginalOperationId), receipt = original && obj(original.ResultJson), payload = original && obj(original.PayloadJson);
    if (!original || original.Domain !== chromiumDomain || original.Provider !== 'aliyun' || original.Status !== 'Succeeded' || payload.Action !== 'InstallChromiumRedirect' || payload.Platform !== c.Platform || receipt.Platform !== c.Platform ||
        !ownedReceipt(receipt) || !s.OwnedRule || txt(s.OwnedRule.ConfigId) !== txt(receipt.CloudConfigId) ||
        s.OwnedRule.Exact !== true || s.OtherRulesHash !== receipt.OtherRulesHash) fail('ChromiumRuleOwnershipRequired');
    return { Action: c.Action, BeforeHash: s.SnapshotHash, OtherRulesHash: s.OtherRulesHash,
        OriginalConfigId: txt(receipt.CloudConfigId), AuthorityHash: receipt.AuthorityHash, EvidenceSha256: receipt.EvidenceSha256 };
}
function safe(row) { if (!row) return null; var r = obj(row.ResultJson); return { Id: row.Id, Action: row.Action, Status: row.Status,
    StartedAt: row.StartedAt, RequestKey: row.RequestKey, CloudConfigId: r.CloudConfigId || null,
    CloudWriteStarted: r.CloudWriteStarted === true, AutomaticResubmission: false, ErrorCode: r.ErrorCode || null,
    BeforeHash: row.BeforeHash, OtherRulesHash: r.OtherRulesHash || null }; }
function readLease() {
    var found=V8.FormEngine.GetTableData('mci_cdn_setting',{_Where:[['Tenant','=',tenant],['Provider','=','aliyun'],['Domain','=',chromiumDomain]],_ReadPrimary:true,_SelectFields:['Id'],_PageSize:2});
    if(!found||Number(found.Code)!==1||!found.Data||found.Data.length>1)fail('ChromiumLeaseReadFailed');
    return found.Data[0]||null;
}
function lock(owner) {
    // 与 CDN 通用处置使用同一条域名租约，创建冲突后按实际主键继续。
    var existing=readLease();
    if(!existing){
        var seed=id('setting|aliyun|'+chromiumDomain),added=V8.FormEngine.AddFormData('mci_cdn_setting',{Id:seed,Tenant:tenant,Provider:'aliyun',Domain:chromiumDomain,ConfigJson:'{}',LeaseUntil:0,LeaseOwner:''});
        existing=added&&Number(added.Code)===1?{Id:seed}:readLease();
    }
    var leaseId=txt(existing&&existing.Id),now=clock();
    if(!leaseId)fail('ChromiumLeaseCreateFailed');
    return Number(V8.Db.FromSql("UPDATE mci_cdn_setting SET LeaseOwner=@owner,LeaseUntil=@until WHERE Id=@id AND Tenant=@tenant AND Provider='aliyun' AND Domain=@domain AND (IsDeleted=0 OR IsDeleted IS NULL) AND (LeaseUntil IS NULL OR LeaseUntil<@now)")
        .AddInParameter('@owner',owner).AddInParameter('@until',now+900).AddInParameter('@id',leaseId).AddInParameter('@tenant',tenant).AddInParameter('@domain',chromiumDomain).AddInParameter('@now',now).ExecuteNonQuery())===1?leaseId:null;
}
function renew(owner,leaseId) {
    var now=clock();
    if(Number(V8.Db.FromSql("UPDATE mci_cdn_setting SET LeaseUntil=@until WHERE Id=@id AND Tenant=@tenant AND Provider='aliyun' AND Domain=@domain AND (IsDeleted=0 OR IsDeleted IS NULL) AND LeaseOwner=@owner AND LeaseUntil>@clock")
        .AddInParameter('@until',now+900).AddInParameter('@id',leaseId).AddInParameter('@tenant',tenant)
        .AddInParameter('@domain',chromiumDomain).AddInParameter('@owner',owner).AddInParameter('@clock',now).ExecuteNonQuery())!==1)fail('ChromiumLeaseLost');
}
function unlock(owner,leaseId) {
    V8.Db.FromSql("UPDATE mci_cdn_setting SET LeaseUntil=0,LeaseOwner=@empty WHERE Id=@id AND Tenant=@tenant AND Provider='aliyun' AND Domain=@domain AND LeaseOwner=@owner")
        .AddInParameter('@empty','').AddInParameter('@id',leaseId).AddInParameter('@tenant',tenant).AddInParameter('@domain',chromiumDomain).AddInParameter('@owner',owner).ExecuteNonQuery();
}
function ownedReceipt(r) {
    var q = r && r.CloudWriteReceipt;
    return !!q && q.Protocol === 'AliyunCdnBatchConfigReceipt/1' && q.DomainName === chromiumDomain
        && q.FunctionName === 'host_redirect' && typeof q.RequestId === 'string' && /^[A-Za-z0-9-]{8,128}$/.test(q.RequestId)
        && typeof q.ConfigId === 'string' && /^[1-9][0-9]{0,31}$/.test(q.ConfigId) && q.ConfigId === txt(r.CloudConfigId);
}
function installReceipt(data) {
    var list = data && data.DomainConfigList && data.DomainConfigList.DomainConfigModel;
    if (!list || typeof list === 'string' || list.length !== 1 || !list[0] ||
        typeof data.RequestId !== 'string' || !/^[A-Za-z0-9-]{8,128}$/.test(data.RequestId)) fail('ChromiumCloudOwnershipUnproven');
    var q = list[0], raw = q.ConfigId;
    if ((typeof raw !== 'string' && typeof raw !== 'number') ||
        (typeof raw === 'number' && (!isFinite(raw) || Math.floor(raw) !== raw || raw > 9007199254740991)) ||
        !/^[1-9][0-9]{0,31}$/.test(String(raw)) || q.DomainName !== chromiumDomain || q.FunctionName !== 'host_redirect')
        fail('ChromiumCloudOwnershipUnproven');
    return { Protocol:'AliyunCdnBatchConfigReceipt/1', RequestId:data.RequestId, DomainName:q.DomainName,
        FunctionName:q.FunctionName, ConfigId:String(raw) };
}

function verify(row, s) {
    var r = obj(row.ResultJson), c = obj(row.PayloadJson);
    if (r.CloudWriteStarted !== true || s.OtherRulesHash !== r.OtherRulesHash) return false;
    if (c.Action === 'RemoveChromiumRedirect') return !s.OwnedRule;
    return !!s.OwnedRule && s.OwnedRule.Exact === true && s.OwnedRule.Status === 'success' && !s.BlockingReasons.length &&
        ownedReceipt(r) && txt(r.CloudConfigId) === txt(s.OwnedRule.ConfigId);
}
function reconcile(row) {
    if (!row || ['Running', 'Unknown', 'AwaitingVerification'].indexOf(row.Status) < 0) return row;
    chromiumDomain = fixedDomain(row.Domain);
    var s = snapshot(obj(row.PayloadJson).Platform), r = obj(row.ResultJson);
    if (obj(row.PayloadJson).Action === 'InstallChromiumRedirect' && !ownedReceipt(r)) {
        r.ErrorCode = 'ChromiumCloudOwnershipUnproven';
        return write({ Id:row.Id, Status:'Unknown', ResultJson:JSON.stringify(r) }, false);
    }
    if (obj(row.PayloadJson).Action === 'InstallChromiumRedirect' && s.OwnedRule && txt(s.OwnedRule.ConfigId) !== txt(r.CloudConfigId)) {
        r.ErrorCode = 'ChromiumRuleOwnershipConflict';
        return write({ Id:row.Id, Status:'Unknown', ResultJson:JSON.stringify(r) }, false);
    }
    if (verify(row, s)) {
        r.ErrorCode = null;
        return write({ Id: row.Id, Status: 'Succeeded', AfterJson: JSON.stringify(s), ResultJson: JSON.stringify(r) }, false);
    }
    return row;
}
try {
    if (tenant.toLowerCase() !== 'itdos') fail('ChromiumTenantDenied');
    var auth = V8.Method.GetSystemObservability({ Action: 'Snapshot', IncludeHost: false, WindowMinutes: 1, Top: 1 });
    if (!auth || auth.Code !== 1) fail('ChromiumAdministratorRequired');
    if (p.Action === 'State') { chromiumDomain = fixedDomain(p.Domain); return { Code: 1, Data: snapshot(p.Platform) }; }
    if (p.Action === 'Reconcile') {
        var row = one(txt(p.Id));
        if (!row || ['InstallChromiumRedirect', 'RemoveChromiumRedirect'].indexOf(row.Action) < 0) fail('ChromiumOperationNotFound');
        return { Code: 1, Data: safe(reconcile(row)) };
    }
    var c = command(p.Command), request = txt(p.RequestKey), operationId, old;
    // Replays return the original write-ahead outcome even if Ready has expired or the rule now exists.
    if (p.Action === 'Submit') {
        if (!/^[a-zA-Z0-9-]{8,80}$/.test(request)) fail('ChromiumRequestKeyInvalid');
        operationId = id('operation|' + request); old = one(operationId);
        if (old) {
            if (hash(obj(old.PayloadJson)) !== hash(c)) fail('ChromiumRequestKeyConflict');
            return { Code: 1, Data: safe(old) };
        }
    }
    var s = snapshot(c.Platform), expected = plan(c, s);
    if (p.Action === 'Preview') {
        var expires = clock() + 300;
        return { Code: 1, Data: { Command: c, BeforeHash: s.SnapshotHash, ExpiresAt: expires,
            PreviewToken: hash({ Tenant: tenant, Command: c, Plan: expected, ExpiresAt: expires }),
            Plan: expected, ReadOnly: true, Warning: '仅精确 Chromium 路径；真实 CDN 传播、Range 与费用仍需独立验收。' } };
    }
    if (p.Action !== 'Submit') fail('ChromiumActionDenied');
    var expiresAt = Number(p.ExpiresAt);
    if (!isFinite(expiresAt) || Math.floor(expiresAt) !== expiresAt || expiresAt <= clock() || expiresAt > clock() + 300 ||
        txt(p.BeforeHash) !== s.SnapshotHash || txt(p.PreviewToken) !== hash({ Tenant: tenant, Command: c, Plan: expected, ExpiresAt: expiresAt })) fail('ChromiumPreviewExpiredOrChanged');
    var owner = V8.Method.NewGuid(), leaseId = lock(owner);
    if (!leaseId) fail('ChromiumDomainBusy');
    try {
        // A concurrent administrator may have submitted the same request before the lease was acquired.
        old = one(operationId);
        if (old) { if (hash(obj(old.PayloadJson)) !== hash(c)) fail('ChromiumRequestKeyConflict'); return { Code: 1, Data: safe(old) }; }
        var fresh = snapshot(c.Platform), finalPlan = plan(c, fresh);
        if (fresh.SnapshotHash !== s.SnapshotHash || hash(finalPlan) !== hash(expected)) fail('ChromiumCloudChanged');
        var result = { Platform:c.Platform, CloudWriteStarted: false, AutomaticResubmission: false, OtherRulesHash: expected.OtherRulesHash,
            AuthorityHash: expected.AuthorityHash, EvidenceSha256: expected.EvidenceSha256, CloudConfigId: expected.OriginalConfigId || null };
        var operation = write({ Id: operationId, RequestKey: request, Provider: 'aliyun', Domain: chromiumDomain, Action: c.Action,
            Status: 'Running', PayloadJson: JSON.stringify(c), BeforeJson: JSON.stringify(fresh), BeforeHash: fresh.SnapshotHash,
            ResultJson: JSON.stringify(result), ExpireAt: 0, Origin: 'Manual', ExpiryOf: '', CreatedBy: txt(V8.CurrentUser && V8.CurrentUser.Account), StartedAt: clock() }, true);
        try {
            renew(owner,leaseId);
            result.CloudWriteStarted = true;
            operation = write({ Id: operationId, ResultJson: JSON.stringify(result) }, false);
            var submitted = cloud(c.Action === 'InstallChromiumRedirect' ? 'ChromiumRedirectInstall' : 'ChromiumRedirectRemove',
                { Platform:c.Platform, ExpectedSnapshotHash: fresh.SnapshotHash, ExpectedOtherRulesHash: expected.OtherRulesHash, OriginalConfigId: expected.OriginalConfigId,
                    OperationId: operationId, LeaseOwner: owner });
            if (c.Action === 'InstallChromiumRedirect') {
                result.CloudWriteReceipt = installReceipt(submitted);
                result.CloudConfigId = result.CloudWriteReceipt.ConfigId;
            }
            operation = write({ Id: operationId, Status: 'AwaitingVerification', ResultJson:JSON.stringify(result) }, false);
            operation = reconcile(operation);
        } catch (_) {
            // Never replay an uncertain cloud operation. The original operation is the recovery identity.
            result.ErrorCode = 'ChromiumCloudOutcomeUnknown';
            operation = write({ Id: operationId, Status: 'Unknown', ResultJson: JSON.stringify(result) }, false);
        }
        return { Code: 1, Data: safe(operation) };
    } finally { unlock(owner,leaseId); }
} catch (e) {
    var code = txt(e.message);
    return { Code: 0, Msg: /^Chromium[A-Za-z]+$/.test(code) ? code : 'ChromiumOperationFailed' };
}
