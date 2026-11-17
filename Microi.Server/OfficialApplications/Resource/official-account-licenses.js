/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 【极重要：这是官方应用托管接口，禁止直接承载个性化代码】
 * 所属官方应用：SaaS引擎
 * ApiEngineKey：official_account_licenses
 * 从可信官方应用源安装、更新或重新安装会恢复本接口；个性化逻辑使用独立租户接口。
 */

/*
 * V8 ApiEngine
 * ApiEngineKey: official_account_licenses
 * Version: v1.0.2
 * Function:
 * - 分页读取本人授权记录，按主库账号权益发现自助签发入口，按需下载本人有效授权文件。
 * - 列表不返回签名正文，签发复用官方授权申请协议，不接收客户端身份或授权等级。
 */

var userId = String(V8.CurrentUser && V8.CurrentUser.Id || '').trim();
if (!userId) return { Code: 1001, Msg: '请先登录。' };
var action = String(V8.Param.Action || 'List');
if (['List', 'Capabilities', 'Download'].indexOf(action) < 0) return { Code: 0, Msg: '不支持的授权动作。' };

function utcTime(value) {
    var text = String(value || '').trim();
    if (!text) return NaN;
    var normalized = text.replace(' ', 'T');
    if (!/(Z|[+-]\d{2}:\d{2})$/i.test(normalized)) normalized += 'Z';
    return Date.parse(normalized);
}

if (action === 'Capabilities' || action === 'Download') {
    var account = V8.Db.FromSql('SELECT Id, Account, Name, Phone, LicenseType, LicenseExpirationDate, State FROM sys_user WHERE Id = @userId AND (IsDeleted = 0 OR IsDeleted IS NULL)')
        .AddInParameter('@userId', userId).First();
    if (!account || Number(account.State) !== 1) return { Code: 1001, Msg: '账号已停用或不存在，请重新登录。' };
    var type = String(account.LicenseType || '').trim().toLowerCase();
    var expiration = String(account.LicenseExpirationDate || '').trim();
    var canGenerate = (type === 'personal' || type === 'enterprise')
        && (!expiration || utcTime(expiration) > Date.now());
    if (action === 'Capabilities') return { Code: 1, Data: {
        CanGenerate: canGenerate, Account: account.Account, Name: account.Name || '', Phone: account.Phone || '',
        ProductType: type === 'enterprise' ? 'Enterprise' : type === 'personal' ? 'Personal' : 'OpenSource',
        LicenseExpirationDate: expiration
    } };
    if (!canGenerate) return { Code: 0, Msg: '仅有效的个人版或企业版账号可下载授权文件。' };
    var recordId = String(V8.Param.RecordId || '').trim();
    if (!/^[A-Za-z0-9-]{1,36}$/.test(recordId)) return { Code: 0, Msg: '授权记录无效。' };
    var record = V8.Db.FromSql('SELECT Id, Status, Revoked, ExpirationDate, LicenseContent FROM diy_license WHERE Id = @recordId AND ApplyUserId = @userId AND IsDeleted = 0')
        .AddInParameter('@recordId', recordId).AddInParameter('@userId', userId).First();
    if (!record || record.Status !== 'Issued' || Number(record.Revoked) === 1
        || !(utcTime(record.ExpirationDate) > Date.now()) || !String(record.LicenseContent || '').trim())
        return { Code: 0, Msg: '该授权不存在、未签发、已撤销或已到期，无法下载。' };
    return { Code: 1, Data: { FileName: 'microi.net.lic', LicenseContent: record.LicenseContent } };
}

var pageIndex = Math.max(1, Math.min(10000, parseInt(V8.Param.PageIndex, 10) || 1));
var result = V8.FormEngine.GetTableData('diy_license', {
    _Where: [['ApplyUserId', '=', userId], ['IsDeleted', '=', 0]],
    _SelectFields: ['Id', 'Name', 'Company', 'ProductType', 'LicenseType', 'HID', 'Status', 'Revoked', 'ExpirationDate', 'UpdateExpirationDate', 'CreateTime', 'UpdateTime', 'RejectReason'],
    _PageIndex: pageIndex, _PageSize: 20, _OrderBy: 'CreateTime', _OrderByType: 'DESC'
});
if (result.Code !== 1) return result;
return { Code: 1, Data: { Records: result.Data || [], Total: Number(result.DataCount || 0), PageIndex: pageIndex, PageSize: 20 } };
