using System.IO.Compression;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using Microi.net;
using Dos.ORM.SeedConversion;

namespace Microi.Tests.Core;

public sealed class OfficialEmptyDatabaseDownloadTests
{
    [Fact]
    public void CanonicalPrimaryAndVerifiedBackupKeepExplicitPortsWithoutGuessingBucketPaths()
    {
        Assert.Equal("https://file.microi.net/install/microi_empty_mysql57.sql.zip", OfficialSeedPackageUrls.MySql57PackageUrl);
        Assert.Equal(OfficialSeedPackageUrls.PublicReleaseBaseUrl, DatabaseSeedConverter.PublicReleaseBaseUrl);
        var backup = "https://hub.microi.net:1120/itdos/verified/install/microi_empty_mysql57.sql.zip";
        Assert.Equal(new[] { OfficialSeedPackageUrls.MySql57PackageUrl, backup }, OfficialEmptyDatabaseDownload.Sources(backup).Select(value => value.AbsoluteUri));
        foreach (var denied in new[] { "http://hub.microi.net/x", "https://user:password@hub.microi.net/x", "https://hub.microi.net/x?q=1", "https://hub.microi.net/x#fragment" })
            Assert.Single(OfficialEmptyDatabaseDownload.Sources(denied));
    }

    [Fact]
    public async Task TransientPrimaryIsRetriedOnceThenVerifiedBackupSucceeds()
    {
        var bytes = Package();
        using var fixture = new DownloadFixture(request => request.RequestUri!.Host == "file.microi.net"
            ? new HttpResponseMessage(HttpStatusCode.ServiceUnavailable) : Response(bytes));
        var result = await OfficialEmptyDatabaseDownload.DownloadAsync(fixture.Path, fixture.Backup, fixture.Client,
            verifiedSha256: Hash(bytes), verifiedSize: bytes.Length);
        Assert.Equal("TrustedFileServerBak", result);
        Assert.Equal(3, fixture.Requests.Count);
        Assert.Equal(bytes, File.ReadAllBytes(fixture.Path));
    }

    [Fact]
    public async Task RedirectsAndInvalidArchivesNeverBecomeImportedSql()
    {
        foreach (var primary in new[] { 302, 200, 404 })
        {
            using var fixture = new DownloadFixture(request => request.RequestUri!.Host == "file.microi.net"
                ? new HttpResponseMessage((HttpStatusCode)primary) { Content = new StringContent("<html>not a SQL zip</html>"), Headers = { Location = new Uri("https://other.example/forbidden") } }
                : Response(Package()));
            await OfficialEmptyDatabaseDownload.DownloadAsync(fixture.Path, fixture.Backup, fixture.Client);
            Assert.Equal(2, fixture.Requests.Count);
            Assert.DoesNotContain(fixture.Requests, value => value.Host == "other.example");
        }
    }

    [Fact]
    public async Task BothSourcesFailWithBoundedAttemptsAndNoPartialPackage()
    {
        using var fixture = new DownloadFixture(_ => new HttpResponseMessage(HttpStatusCode.ServiceUnavailable));
        var error = await Assert.ThrowsAsync<IOException>(() => OfficialEmptyDatabaseDownload.DownloadAsync(fixture.Path, fixture.Backup, fixture.Client));
        Assert.Equal(4, fixture.Requests.Count);
        Assert.False(File.Exists(fixture.Path));
        Assert.Contains("未执行导入", error.Message);
        Assert.NotNull(error.InnerException);
    }

    [Fact]
    public async Task SizeAndDigestMismatchFailClosedInsteadOfUsingStaleCdnBytes()
    {
        foreach (var mode in new[] { "limit", "hash", "size" })
        {
            var bytes = Package();
            using var fixture = new DownloadFixture(_ => Response(bytes));
            await Assert.ThrowsAsync<IOException>(() => OfficialEmptyDatabaseDownload.DownloadAsync(fixture.Path, fixture.Backup, fixture.Client,
                maximumPackageBytes: mode == "limit" ? bytes.Length - 1 : 2048,
                verifiedSha256: mode == "hash" ? new string('0', 64) : Hash(bytes),
                verifiedSize: mode == "size" ? bytes.Length + 1 : bytes.Length));
            Assert.Equal(2, fixture.Requests.Count);
            Assert.False(File.Exists(fixture.Path));
        }
    }

    [Fact]
    public async Task AReadOnlyNetworkFaultGetsOneRetryAndNeverReplaysTenantCreation()
    {
        var attempts = 0;
        using var fixture = new DownloadFixture(_ => ++attempts == 1 ? throw new HttpRequestException("offline") : Response(Package()));
        Assert.Equal("CDNCacheBusted", await OfficialEmptyDatabaseDownload.DownloadAsync(fixture.Path, fixture.Backup, fixture.Client));
        Assert.Equal(2, attempts);
    }

    private static byte[] Package()
    {
        using var stream = new MemoryStream();
        using (var archive = new ZipArchive(stream, ZipArchiveMode.Create, true))
        using (var writer = new StreamWriter(archive.CreateEntry("microi_empty_mysql57.sql").Open(), Encoding.UTF8))
            writer.Write("CREATE TABLE example (Id varchar(50));");
        return stream.ToArray();
    }
    private static string Hash(byte[] bytes) => Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
    private static HttpResponseMessage Response(byte[] bytes) => new(HttpStatusCode.OK) { Content = new ByteArrayContent(bytes) };

    private sealed class DownloadFixture : HttpMessageHandler, IDisposable
    {
        private readonly Func<HttpRequestMessage, HttpResponseMessage> respond;
        internal readonly List<Uri> Requests = new();
        internal string Path { get; } = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "microi-empty-download-" + Guid.NewGuid().ToString("N") + ".zip");
        internal string Backup => "https://hub.microi.net:1120/itdos/verified/install/microi_empty_mysql57.sql.zip";
        internal HttpClient Client { get; }
        internal DownloadFixture(Func<HttpRequestMessage, HttpResponseMessage> respond) { this.respond = respond; Client = new HttpClient(this, false); }
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Requests.Add(request.RequestUri!);
            return Task.FromResult(respond(request));
        }
        protected override void Dispose(bool disposing)
        {
            if (disposing) { Client.Dispose(); if (File.Exists(Path)) File.Delete(Path); }
            base.Dispose(disposing);
        }
    }
}
