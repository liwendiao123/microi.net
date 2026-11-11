using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace Microi.net.Payments
{
    /// <summary>服务端的固定付款身份；不把浏览器提交的金额或商户身份作为事实源。</summary>
    public sealed class FrozenPaymentOrder
    {
        public string Tenant { get; set; } = "";
        public string BusinessId { get; set; } = "";
        public string OwnerId { get; set; } = "";
        public string OrderNo { get; set; } = "";
        public string Provider { get; set; } = "";
        public string MerchantId { get; set; } = "";
        public string AppId { get; set; } = "";
        public string ChannelKey { get; set; } = "";
        public int ConfigRevision { get; set; }
        public string ConfigFingerprint { get; set; } = "";
        public string Product { get; set; } = "";
        public string Currency { get; set; } = "CNY";
        public long AmountFen { get; set; }
        public string PlanSnapshotHash { get; set; } = "";
        public string Description { get; set; } = "";
        public DateTimeOffset ExpiresAtUtc { get; set; }
        internal FrozenPaymentOrder Copy() => (FrozenPaymentOrder)MemberwiseClone();
    }

    /// <summary>只在可信配置加载器内创建，不能通过HTTP绑定私钥、密钥或任意供应商端点。</summary>
    public sealed class PaymentChannelMaterial
    {
        public string Tenant { get; set; } = "";
        public string ChannelKey { get; set; } = "";
        public int Revision { get; set; }
        public string Fingerprint { get; set; } = "";
        public string Provider { get; set; } = "";
        public string MerchantId { get; set; } = "";
        public string AppId { get; set; } = "";
        public string BusinessEngineKey { get; set; } = "";
        public string MerchantCertificateSerial { get; set; } = "";
        public string MerchantPrivateKeyPem { get; set; } = "";
        public bool NewOrdersEnabled { get; set; }
        public string[] Products { get; set; } = Array.Empty<string>();
        public Uri NotifyBase { get; set; }
        public Uri PublicSiteBase { get; set; }
        public List<PaymentVerificationKey> VerificationKeys { get; set; } = new List<PaymentVerificationKey>();
        public List<byte[]> WechatApiV3Keys { get; set; } = new List<byte[]>();
        // 不实现含秘密的ToString/JSON投影；控制器只投影状态、版本、指纹和HasSecret。
    }

    public sealed class PaymentVerificationKey
    {
        public string Id { get; set; } = "";
        public string PublicKeyPem { get; set; } = "";
        public DateTimeOffset NotBeforeUtc { get; set; }
        public DateTimeOffset NotAfterUtc { get; set; }
        public bool Revoked { get; set; }
    }

    /// <summary>验签后的供应商付款消息，只有协议实现可以构造。</summary>
    public sealed class VerifiedProviderPayment
    {
        internal VerifiedProviderPayment(string provider, string merchant, string app, string order,
            string trade, string notification, long amount, string currency, string product, string paidAt)
        {
            Provider=provider; MerchantId=merchant; AppId=app; OrderNo=order; TradeNo=trade;
            NotificationId=notification; AmountFen=amount; Currency=currency; Product=product;
            ProviderPaidAt=paidAt;
        }
        public string Provider { get; }
        public string MerchantId { get; }
        public string AppId { get; }
        public string OrderNo { get; }
        public string TradeNo { get; }
        public string NotificationId { get; }
        public long AmountFen { get; }
        public string Currency { get; }
        public string Product { get; }
        public string ProviderPaidAt { get; }
    }

    /// <summary>已与服务器冻结订单精确绑定的付款证明；不是可反序列化的请求DTO。</summary>
    public sealed class VerifiedPaymentReceipt
    {
        internal VerifiedPaymentReceipt(FrozenPaymentOrder order, VerifiedProviderPayment provider,
            string eventId, string proofHash)
        { _order=order.Copy(); Payment=provider; EventId=eventId; ProofHash=proofHash; }
        private readonly FrozenPaymentOrder _order;
        public FrozenPaymentOrder Order => _order.Copy();
        public VerifiedProviderPayment Payment { get; }
        public string EventId { get; }
        public string ProofHash { get; }
    }

    public sealed class PaymentGatewayException : Exception
    {
        public PaymentGatewayException(string reason) : base(reason) { Reason=reason; }
        public string Reason { get; }
    }

    public sealed class PaymentCreateAttempt
    {
        public FrozenPaymentOrder Order { get; set; }
        public long Fence { get; set; }
        public string State { get; set; } = "";
        public bool Claimed { get; set; }
        public bool MustQueryFirst { get; set; }
        public PaymentCreation ExistingCreation { get; set; }
    }

    public sealed class PaymentCreation
    {
        public string State { get; set; } = "";
        public string Kind { get; set; } = "";
        public string PaymentUri { get; set; } = "";
        public DateTimeOffset ExpiresAtUtc { get; set; }
    }

    public sealed class PaymentQueryResult
    {
        // Paid, NotPaid, Closed, NotFound；未知网络/验签异常必须抛异常，不能当NotFound。
        public string State { get; set; } = "";
        public VerifiedProviderPayment Payment { get; set; }
    }

    public sealed class PaymentAppliedResult
    {
        public bool Durable { get; set; }
        public bool AlreadyApplied { get; set; }
        public bool ReconciliationHold { get; set; }
    }

    /// <summary>接口实现必须以可信租户读取配置；已有订单不受“禁止新订单”开关阻断。</summary>
    public interface IPaymentChannelStore
    {
        Task<PaymentChannelMaterial> LoadForCreateAsync(string tenant, string channel, CancellationToken cancellation);
        Task<PaymentChannelMaterial> LoadForExistingAsync(string tenant, string channel, int revision, CancellationToken cancellation);
    }

    /// <summary>每次调用是独立数据库事务。商户网络在这些方法返回后执行，不持订单/钱包锁。</summary>
    public interface IPaymentBusinessDispatcher
    {
        Task<PaymentCreateAttempt> PrepareCreateAsync(PaymentChannelMaterial channel, string owner,
            string businessId, string selectedProduct, DateTimeOffset now, CancellationToken cancellation);
        Task RecordCreationAsync(FrozenPaymentOrder order, long fence, PaymentCreation creation, CancellationToken cancellation);
        Task RecordUnknownAsync(FrozenPaymentOrder order, long fence, string reason, CancellationToken cancellation);
        Task<FrozenPaymentOrder> LoadExistingAsync(PaymentChannelMaterial channel, string orderNo, CancellationToken cancellation);
        Task<FrozenPaymentOrder> LoadOwnedAsync(string tenant, string owner, string businessId, CancellationToken cancellation);
        Task<PaymentAppliedResult> ApplyAsync(VerifiedPaymentReceipt receipt, CancellationToken cancellation);
    }

    public interface IPaymentProviderClient
    {
        Task<PaymentCreation> CreateAsync(PaymentChannelMaterial channel, FrozenPaymentOrder order,
            string trustedClientIp, CancellationToken cancellation);
        Task<PaymentQueryResult> QueryAsync(PaymentChannelMaterial channel, FrozenPaymentOrder order, CancellationToken cancellation);
    }

    /// <summary>MCP metadata boundary; secret input is reserved for the native HTTPS administrator endpoint.</summary>
    public interface IPaymentChannelAdministration
    {
        Task<JObject> InspectAsync(string trustedTenant,string channelKey,CancellationToken cancellation);
        Task<JObject> SaveMetadataAsync(string trustedTenant,JObject nonSecretMetadata,CancellationToken cancellation);
    }
}
