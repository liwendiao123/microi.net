using Dos.Common;
using Newtonsoft.Json.Linq;

namespace Microi.net.Api;

public partial class MicroAppController
{
    internal static async Task<DosResult> ResolveFormComponentAsync(
        CurrentToken token,
        string? requestedTenant,
        JObject body)
    {
        if (!SaasPromotionSecurity.HasAuthenticatedSession(token))
            return new DosResult(1001, null, "登录状态已失效，请重新登录。");
        if (!string.IsNullOrWhiteSpace(requestedTenant)
            && !string.Equals(requestedTenant, token.OsClient, StringComparison.OrdinalIgnoreCase))
            return new DosResult(0, new { ReasonCode = "TENANT_MISMATCH" }, "当前登录租户与请求租户不一致。");

        var menuId = ReadContextString(body, "SysMenuId");
        var tableId = ReadContextString(body, "TableId");
        var fieldId = ReadContextString(body, "FieldId");
        var recordId = ReadContextString(body, "RecordId");
        var componentPath = ReadContextString(body, "LegacyComponentPath");
        if (string.IsNullOrEmpty(menuId) || string.IsNullOrEmpty(tableId) || string.IsNullOrEmpty(fieldId)
            || recordId == null || MicroAppComponentResolver.NormalizeLegacyPath(componentPath) == null)
            return new DosResult(0, new { ReasonCode = "MICRO_APP_COMPONENT_CONTEXT_REQUIRED" }, "缺少有效的表单组件上下文。");

        var currentUser = token.CurrentUser;
        if (!UserAccessKeySecurity.AreMenuReferencesAllowed(currentUser, new[] { menuId }, isRead: true)
            || !UserAccessKeySecurity.AreTableReferencesAllowed(currentUser, new[] { tableId }, isRead: true)
            || !UserAccessKeySecurity.AreFieldReferencesAllowed(currentUser, new[] { fieldId }))
            return ComponentUnavailable();

        try
        {
            var child = body.GetValue("TableChildAuth", StringComparison.OrdinalIgnoreCase)
                ?? body.GetValue("_TableChildAuth", StringComparison.OrdinalIgnoreCase);
            var childAuthorization = child is JObject direct ? direct.ToObject<TableChildAuthorizationContext>() : null;
            if (child?.Type is not (null or JTokenType.Null) && childAuthorization == null)
                return ComponentUnavailable();

            var request = new MicroAppComponentResolver.Request(menuId, tableId, fieldId, recordId, componentPath, childAuthorization);
            var database = OsClientExtend.GetClient(token.OsClient)?.Db;
            var page = await new MicroAppComponentResolver(MicroiEngine.FormEngine)
                .ResolveAsync(database, token.OsClient, currentUser, request);
            if (page == null) return ComponentUnavailable();
            var appKey = (string)page["MicroServiceKey"];
            var serviceId = (string)page["MicroServiceId"];
            var service = await GetServiceByField(token.OsClient, "MsKey", appKey, includeAssetPayloads: false);

            // 组件 iframe 会接收当前用户会话。仅挂载有明确版本的吾码托管产物，
            // 页面登记在仅发布产物时可能保留旧版本。使用已启用服务的当前版本，
            // 不接受应用地址或版本的请求参数覆盖。
            if (!IsTrustedComponentService(service, serviceId)) return ComponentUnavailable();

            return BuildResolveResult(token.OsClient, appKey, service, new JObject
            {
                ["Id"] = page["Id"],
                ["PageKey"] = page["PageKey"],
                ["PageTitle"] = page["PageTitle"],
                ["RoutePath"] = page["RoutePath"],
                ["EntryPath"] = page["EntryPath"],
                ["IsEnable"] = 1
            });
        }
        catch (Exception error) when (error is not OperationCanceledException)
        {
            // 缺旧库字段、权限不可用和坏配置都保持同一拒绝回包；避免把 SQL、元数据或测试记录泄露给普通会话。
            return ComponentUnavailable();
        }
    }

    internal static bool IsTrustedComponentService(JObject? service, string serviceId) =>
        IsUsable(service) && IsManagedStorage(service)
        && SaasPromotionSecurity.Flag(service?["IsEnable"])
        && string.Equals(serviceId, (string?)service?["Id"], StringComparison.OrdinalIgnoreCase)
        && !string.IsNullOrWhiteSpace((string?)service?["BuildVersion"]);

    private static string? ReadContextString(JObject body, string name)
    {
        var value = body?.GetValue(name, StringComparison.OrdinalIgnoreCase);
        if (value == null || value.Type == JTokenType.Null) return "";
        if (value.Type != JTokenType.String) return null;
        var text = value.Value<string>()?.Trim();
        return text?.Length <= 512 && !text.Any(char.IsControl) ? text : null;
    }

    private static DosResult ComponentUnavailable() => new(
        0, new { ReasonCode = "MICRO_APP_COMPONENT_NOT_AVAILABLE" }, "该表单组件不可用或当前用户没有访问权限。");
}
