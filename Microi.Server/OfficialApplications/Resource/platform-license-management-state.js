/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 【极重要：这是官方应用托管接口，禁止直接承载个性化代码】
 * 所属官方应用：SaaS引擎
 * ApiEngineKey：platform-license-management-state
 * 从可信吾码官方应用源安装、更新或重新安装“SaaS引擎”，都会以官方源码恢复此 Managed 接口。
 * 强烈建议仅修改该应用声明的 CreateIfMissing 个性化 Hook；若当前阶段没有 Hook，
 * 请新增独立租户接口并由官方接口通过受支持扩展点调用，禁止直接修改本接口。
 */

/* V8 ApiEngine | ApiEngineKey: platform-license-management-state | Version: v1.0.1 */
// /api/License/GetManagementState 与现代 Key 使用同一实现。这里只读，不执行授权写入。
if (!V8.CurrentUser || !V8.CurrentUser.Id) return { Code: 1001, Msg: '请先登录后查看授权信息。' };
if (typeof V8.Method.ReadLicenseAccessScope !== 'function')
  return { Code: 0, Msg: '当前后端尚不支持授权读取原子，请先更新后端程序。', DataAppend: { ErrorCode: 'LicenseReadAtomsUnavailable' } };
var scope = V8.Method.ReadLicenseAccessScope();
if (!scope || scope.Code !== 1) return scope;
var verification = V8.Method.ReadLicenseVerification();
if (!verification || verification.Code !== 1) return verification;
var ai = V8.Method.ReadAiLicenseVerification();
if (!ai || ai.Code !== 1) return ai;
var data = {};
function copy(source, names) {
  for (var i = 0; i < names.length; i++) if (source && source[names[i]] !== undefined) data[names[i]] = source[names[i]];
}
copy(verification.Data, ['IsLicensed', 'ProductType', 'ExpirationDate', 'IssuedDate', 'ValidationMessage']);
copy(ai.Data, ['OnlineAiLicensed', 'AiProductType', 'LicenseProviderAssemblyVersion', 'MicroiAiAssemblyVersion']);
copy(scope.Data, ['CurrentOsClient', 'MainOsClient', 'IsMainTenant']);
data.CanManageLicense = scope.Data.IsAdministrator === true && scope.Data.IsMainTenant === true;
data.CanReadServerNodes = data.CanManageLicense && scope.Data.CanReadServerNodes === true;
if (scope.Data.IsAdministrator === true) copy(verification.Data, ['HID', 'Company', 'LicenseVersion']);
if (scope.Data.IsAdministrator === true && scope.Data.IsMainTenant === true) {
  var subject = V8.Method.ReadLicenseSubject();
  if (!subject || subject.Code !== 1) return subject;
  copy(subject.Data, ['Name', 'Account', 'AccountName', 'Phone', 'UpdateExpirationDate', 'LicenseVersion']);
}
return { Code: 1, Data: data, Msg: '获取授权状态成功' };
