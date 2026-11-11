/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 【极重要：这是官方应用托管接口，禁止直接承载个性化代码】
 * 所属官方应用：系统设置
 * ApiEngineKey：platform-payment-channel-metadata
 * 从可信官方源安装、更新或重新安装“系统设置”会恢复本接口；本接口不提供租户支付业务Hook。
 * 客户订单与积分适配应使用各自固定的StopHttp业务接口，不在此保存商户秘密或支付状态。
 */

/*
 * V8 ApiEngine
 * ApiEngineKey: platform-payment-channel-metadata
 * Version: v1.0.0
 * Function:
 * - 当前租户有效平台管理员专用支付通道元数据桥；仅Inspect与版本化SaveMetadata。
 * - 秘密由专用HTTPS协议窗口录入；拒绝未知字段、租户覆盖、私钥、APIv3 key和支付业务操作。
 */

var paymentMetadataInput = V8.Param || {};
var paymentMetadataAction = String(paymentMetadataInput.Action || 'Inspect');
if (['Inspect', 'SaveMetadata'].indexOf(paymentMetadataAction) < 0)
    return { Code: 0, Msg: 'PaymentMetadataActionRejected' };
var paymentMetadata = paymentMetadataInput.Metadata;
if (!paymentMetadata || typeof paymentMetadata !== 'object' || Array.isArray(paymentMetadata))
    return { Code: 0, Msg: 'PaymentMetadataRequired' };
var paymentMetadataAllowed = paymentMetadataAction === 'Inspect' ? ['ChannelKey'] : [
    'ChannelKey', 'ExpectedVersion', 'Provider', 'MerchantId', 'AppId', 'BusinessEngineKey',
    'MerchantCertificateSerial', 'Products', 'NotifyBase', 'PublicSiteBase', 'NewOrdersEnabled'
];
// Native边界仍重新鉴权、校验类型/版本和可用性；此处先拒绝秘密或任意扩展字段，不透传V8.Param身份。
var paymentMetadataKeys = Object.keys(paymentMetadata);
for (var paymentMetadataIndex = 0; paymentMetadataIndex < paymentMetadataKeys.length; paymentMetadataIndex++) {
    if (paymentMetadataAllowed.indexOf(paymentMetadataKeys[paymentMetadataIndex]) < 0)
        return { Code: 0, Msg: 'MetadataFieldsOnly' };
}
return V8.Method.RunPlatformApiRuntime({
    RuntimeKey: 'PaymentChannelMetadata', Action: paymentMetadataAction, Param: paymentMetadata
});
