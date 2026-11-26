using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Microsoft.AspNetCore.Server.Kestrel.Core;

namespace Microi.Panel.Panel;

/// <summary>从运维配置建立独立的工作负载 TLS 入口，证书私钥只保存在面板数据目录。</summary>
internal sealed class WorkloadHttpsListener : IDisposable
{
    internal const int Port = 8444;
    internal const string Prefix = "/workload-https/v1";
    private readonly Uri? origin;
    private readonly X509Certificate2? certificate;

    internal WorkloadHttpsListener(OpsOptions options)
    {
        if (string.IsNullOrWhiteSpace(options.WorkloadHttpsUrl)) return;
        origin = ParseOrigin(options.WorkloadHttpsUrl);
        certificate = LoadCertificate(options.DataDir, IPAddress.Parse(origin.Host));
    }

    internal bool Enabled => certificate != null;

    internal static Uri ParseOrigin(string value)
    {
        var url = OpsOptions.SafeUrl(value);
        if (url.Scheme != Uri.UriSchemeHttps || url.AbsolutePath != "/" || url.Port < 1024
            || !IPAddress.TryParse(url.Host, out var address) || address.AddressFamily != AddressFamily.InterNetwork
            || address.GetAddressBytes()[0] is 0 or >= 224)
            throw new OpsException("工作负载 HTTPS 入口必须为明确的 IPv4 根地址及 1024–65535 端口。");
        return url;
    }

    internal void Configure(KestrelServerOptions server)
    {
        if (certificate != null)
            server.ListenAnyIP(Port, listener => listener.UseHttps(certificate));
    }

    internal static bool AcceptsRequest(HttpContext context)
    {
        var publicRoute = context.Request.Path.StartsWithSegments(Prefix, StringComparison.Ordinal);
        return context.Connection.LocalPort == Port ? publicRoute && context.Request.IsHttps : !publicRoute;
    }

    internal object? Describe(JavaWorkloadNode node)
    {
        if (!node.PublicHttps || origin == null || certificate == null) return null;
        var baseUrl = origin.GetLeftPart(UriPartial.Authority) + $"{Prefix}/{node.Tenant}/{node.AppKey}";
        return new
        {
            BaseUrl = baseUrl,
            ReadinessUrl = baseUrl + "/readyz",
            CertificateSha256 = certificate.GetCertHashString(HashAlgorithmName.SHA256).ToLowerInvariant(),
            CertificatePem = certificate.ExportCertificatePem(),
            CertificateExpiresAt = certificate.NotAfter.ToUniversalTime()
        };
    }

    internal static X509Certificate2 LoadCertificate(string directory, IPAddress address)
    {
        if (address.AddressFamily != AddressFamily.InterNetwork)
            throw new ArgumentException("工作负载证书要求 IPv4 地址。", nameof(address));
        var storage = Path.Combine(directory, "workload-https");
        Directory.CreateDirectory(storage);
        if (File.GetAttributes(storage).HasFlag(FileAttributes.ReparsePoint))
            throw new OpsException("工作负载证书目录不能为链接。");
        var restricted = UnixFileMode.UserRead | UnixFileMode.UserWrite;
        if (!OperatingSystem.IsWindows())
            File.SetUnixFileMode(storage, restricted | UnixFileMode.UserExecute);
        var certificateFile = Path.Combine(storage, $"{address}.pfx");
        using var lockFile = File.Open(Path.Combine(storage, "certificate.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
        if (File.Exists(certificateFile))
        {
            if (File.GetAttributes(certificateFile).HasFlag(FileAttributes.ReparsePoint)
                || (!OperatingSystem.IsWindows() && (File.GetUnixFileMode(certificateFile) & ~restricted) != 0))
                throw new OpsException("工作负载证书文件权限无效。");
            var existing = X509CertificateLoader.LoadPkcs12FromFile(certificateFile, null, X509KeyStorageFlags.EphemeralKeySet);
            if (existing.HasPrivateKey && existing.MatchesHostname(address.ToString(), allowWildcards: false, allowCommonName: false)
                && existing.NotBefore.ToUniversalTime() <= DateTime.UtcNow && existing.NotAfter.ToUniversalTime() > DateTime.UtcNow.AddDays(7))
                return existing;
            existing.Dispose();
        }

        using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var request = new CertificateRequest($"CN={address}", key, HashAlgorithmName.SHA256);
        var san = new SubjectAlternativeNameBuilder();
        san.AddIpAddress(address);
        request.CertificateExtensions.Add(san.Build());
        request.CertificateExtensions.Add(new X509BasicConstraintsExtension(false, false, 0, true));
        request.CertificateExtensions.Add(new X509KeyUsageExtension(X509KeyUsageFlags.DigitalSignature, true));
        request.CertificateExtensions.Add(new X509EnhancedKeyUsageExtension(new OidCollection { new Oid("1.3.6.1.5.5.7.3.1") }, false));
        using var generated = request.CreateSelfSigned(DateTimeOffset.UtcNow.AddMinutes(-5), DateTimeOffset.UtcNow.AddYears(1));
        var export = generated.Export(X509ContentType.Pkcs12);
        var pending = certificateFile + $".{Guid.NewGuid():N}.tmp";
        try
        {
            var write = new FileStreamOptions { Mode = FileMode.CreateNew, Access = FileAccess.Write, Share = FileShare.None };
            if (!OperatingSystem.IsWindows()) write.UnixCreateMode = restricted;
            using (var stream = new FileStream(pending, write))
            {
                stream.Write(export);
                stream.Flush(flushToDisk: true);
            }
            File.Move(pending, certificateFile, overwrite: true);
            return X509CertificateLoader.LoadPkcs12(export, null, X509KeyStorageFlags.EphemeralKeySet);
        }
        finally
        {
            CryptographicOperations.ZeroMemory(export);
            if (File.Exists(pending)) File.Delete(pending);
        }
    }

    public void Dispose() => certificate?.Dispose();
}
