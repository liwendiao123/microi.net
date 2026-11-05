using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using Dos.ORM.SeedConversion;

namespace Microi.net
{
    // Trusted network/file boundary only. Tenant creation and compensation remain
    // in the existing Managed engine; no endpoint can be supplied by its caller.
    internal static class OfficialEmptyDatabaseDownload
    {
        internal const long MaximumPackageBytes = 2L * 1024 * 1024 * 1024;
        internal const long MaximumSqlBytes = 8L * 1024 * 1024 * 1024;
        private static readonly HttpClient Client = new HttpClient(new HttpClientHandler
        {
            AllowAutoRedirect = false,
            UseCookies = false
        }) { Timeout = Timeout.InfiniteTimeSpan };

        internal static IReadOnlyList<Uri> Sources(string trustedBackupUrl)
        {
            var sources = new List<Uri> { new Uri(OfficialSeedPackageUrls.MySql57PackageUrl) };
            // A complete URL comes from the existing verified public-resource
            // resolver. Never infer a bucket or replica path from a host name.
            if (Uri.TryCreate(trustedBackupUrl, UriKind.Absolute, out var backup)
                && backup.Scheme == Uri.UriSchemeHttps && !string.IsNullOrWhiteSpace(backup.Host)
                && string.IsNullOrEmpty(backup.UserInfo) && string.IsNullOrEmpty(backup.Query)
                && string.IsNullOrEmpty(backup.Fragment))
            {
                if (!sources.Contains(backup)) sources.Add(backup);
            }
            return sources;
        }

        internal static void ValidatePackage(string path, long maximumPackageBytes = MaximumPackageBytes)
        {
            var length = new FileInfo(path).Length;
            if (length <= 0 || length > maximumPackageBytes) throw new InvalidDataException("EmptySqlPackageSizeInvalid");
            using var archive = ZipFile.OpenRead(path);
            var entries = archive.Entries.Where(entry => entry.Name.EndsWith(".sql", StringComparison.OrdinalIgnoreCase)).ToArray();
            if (entries.Length != 1 || entries[0].Length <= 0 || entries[0].Length > MaximumSqlBytes
                || entries[0].Length / Math.Max(1, entries[0].CompressedLength) > 250)
                throw new InvalidDataException("EmptySqlArchiveInvalid");
        }

        internal static async Task<string> DownloadAsync(string destination, string trustedBackupUrl,
            HttpClient transport = null, long maximumPackageBytes = MaximumPackageBytes,
            string verifiedSha256 = null, long? verifiedSize = null)
        {
            transport = transport ?? Client;
            Exception lastError = null;
            foreach (var source in Sources(trustedBackupUrl))
            {
                for (var attempt = 0; attempt < 2; attempt++)
                {
                    var retry = false;
                    try
                    {
                        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(45));
                        using var request = new HttpRequestMessage(HttpMethod.Get,
                            source.AbsoluteUri + "?t=" + DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
                        request.Headers.CacheControl = new System.Net.Http.Headers.CacheControlHeaderValue { NoCache = true, NoStore = true };
                        using var response = await transport.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, timeout.Token).ConfigureAwait(false);
                        if (response.StatusCode != HttpStatusCode.OK)
                        {
                            retry = response.StatusCode == HttpStatusCode.RequestTimeout || (int)response.StatusCode == 429 || (int)response.StatusCode >= 500;
                            throw new HttpRequestException("EmptySqlDownloadHttp:" + (int)response.StatusCode);
                        }
                        if (response.Content.Headers.ContentLength > maximumPackageBytes)
                            throw new InvalidDataException("EmptySqlPackageSizeInvalid");
                        using (var input = await response.Content.ReadAsStreamAsync().ConfigureAwait(false))
                        using (var output = new FileStream(destination, FileMode.Create, FileAccess.Write, FileShare.None, 81920, true))
                        {
                            var buffer = new byte[81920];
                            long size = 0;
                            int count;
                            while ((count = await input.ReadAsync(buffer, 0, buffer.Length, timeout.Token).ConfigureAwait(false)) != 0)
                            {
                                size += count;
                                if (size > maximumPackageBytes) throw new InvalidDataException("EmptySqlPackageSizeInvalid");
                                await output.WriteAsync(buffer, 0, count, timeout.Token).ConfigureAwait(false);
                            }
                        }
                        ValidatePackage(destination, maximumPackageBytes);
                        if (verifiedSize.HasValue && new FileInfo(destination).Length != verifiedSize.Value)
                            throw new InvalidDataException("EmptySqlPackageSizeMismatch");
                        if (verifiedSha256 != null)
                        {
                            using var input = File.OpenRead(destination);
                            using var sha = SHA256.Create();
                            var actual = BitConverter.ToString(sha.ComputeHash(input)).Replace("-", "").ToLowerInvariant();
                            if (!string.Equals(actual, verifiedSha256, StringComparison.Ordinal))
                                throw new InvalidDataException("EmptySqlPackageHashMismatch");
                        }
                        return source.Host.Equals("file.microi.net", StringComparison.OrdinalIgnoreCase) ? "CDNCacheBusted" : "TrustedFileServerBak";
                    }
                    catch (Exception error) when (error is HttpRequestException || error is OperationCanceledException || error is IOException || error is InvalidDataException)
                    {
                        lastError = error;
                        if (File.Exists(destination)) File.Delete(destination);
                        // Only a read-only transport fault gets one short retry.
                        // Bad archives, size violations and redirects go to backup.
                        retry = retry || error is OperationCanceledException || error is HttpRequestException && !error.Message.StartsWith("EmptySqlDownloadHttp:", StringComparison.Ordinal);
                        if (!retry || attempt == 1) break;
                    }
                }
            }
            var reason = lastError == null ? "NoDownloadSource" :
                lastError.Message.StartsWith("EmptySql", StringComparison.Ordinal) ? lastError.Message :
                lastError is OperationCanceledException ? "DownloadTimeout" :
                lastError is InvalidDataException ? "InvalidSqlArchive" : "DownloadTransportFailed";
            throw new IOException("官方空库SQL主备下载均失败；未执行导入。原因：" + reason, lastError);
        }
    }
}
