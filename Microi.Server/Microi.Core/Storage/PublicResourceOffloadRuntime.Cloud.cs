using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public static partial class PublicResourceOffloadRuntime
    {
        private static string QualificationKey(Binding binding, string tenant, string app) => RootKey(binding)
            + "qualification:" + tenant.ToLowerInvariant() + ":" + app.ToLowerInvariant();

        private static async Task<JObject> ReadQualificationAsync(Binding binding, string tenant, string app)
        {
            var value = await binding.Redis.StringGetAsync(QualificationKey(binding, tenant, app)).ConfigureAwait(false);
            var proof = value.HasValue ? PublicResourceOffloadProtocol.Open(value.ToString(), binding.Owner, binding.SigningSecret) : null;
            return QualificationSourceMatches(binding, proof)
                && string.Equals(proof.Value<string>("SourceTenant"), tenant, StringComparison.OrdinalIgnoreCase)
                && string.Equals(proof.Value<string>("AppKey"), app, StringComparison.OrdinalIgnoreCase)
                && proof.Value<long>("WindowEndUtc") - proof.Value<long>("WindowStartUtc") == 86400
                && proof.Value<long>("WindowEndUtc") <= DateTimeOffset.UtcNow.ToUnixTimeSeconds()
                && proof.Value<long>("WindowEndUtc") >= DateTimeOffset.UtcNow.AddHours(-48).ToUnixTimeSeconds()
                && PublicResourceOffloadProtocol.ReachedThreshold(proof.Value<long?>("ConfirmedBytesLowerBound"), binding.Config.Value<decimal?>("FileServerBakThresholdGiB")) ? proof : null;
        }

        private static async Task<JArray> ListSafeAsync(Binding binding)
        {
            var output = new JArray();
            var keys = await binding.Redis.SetMembersAsync(RootKey(binding) + "groups").ConfigureAwait(false);
            foreach (var group in UniqueGroups(binding, keys).Take(500))
            {
                var state = await ReadAsync(binding, group.Tenant, group.App).ConfigureAwait(false);
                if (state != null) output.Add(SafeState(state));
                else
                {
                    var proof = await ReadQualificationAsync(binding, group.Tenant, group.App).ConfigureAwait(false);
                    if (proof != null) output.Add(new JObject { ["SourceTenant"] = group.Tenant, ["AppKey"] = group.App, ["State"] = "Qualified", ["Qualification"] = proof });
                }
            }
            return output;
        }

        /// <summary>
        /// 固定只读阿里云运营报表协议，凭据仅由可信配置读取。不能调用已下线且可能不准确的
        /// DescribeDomainTopUrlVisit，也不创建SLS或新的付费服务。缺报表/未覆盖整日只记Pending。
        /// </summary>
        private static async Task<DosResult> CollectAsync(Binding binding, IMicroiLockLease collectorLease, CancellationToken token)
        {
            var now = DateTimeOffset.UtcNow;
            var sourceObservation = await ObserveConfiguredSourceAsync(binding, collectorLease, token).ConfigureAwait(false);
            var previous = await ReadSignedAsync(binding, RootKey(binding) + "last-collection").ConfigureAwait(false);
            JObject aliasBatch = null;
            var summary = await CollectWindowBatchAsync(now, GenericSourceBinding(binding), sourceObservation, previous,
                async (progress, ct) =>
                {
                    RequireCollectionSourceBinding(binding, sourceObservation);
                    await WriteSignedFencedAsync(binding, RootKey(binding) + "last-collection", progress, collectorLease, ct).ConfigureAwait(false);
                },
                async (start, ct) =>
                {
                    RequireCollectionSourceBinding(binding, sourceObservation);
                    return await CollectGenericObjectsAsync(binding, start, start.AddDays(1), new Dictionary<string, long>(), collectorLease, ct).ConfigureAwait(false);
                },
                async ct =>
                {
                    var subscriptions = Content((await CloudReadAsync(binding, "DescribeCdnSubList", new Dictionary<string, string>(), ct).ConfigureAwait(false))["Content"]);
                    // Once per collection, shared by both complete-day windows.
                    aliasBatch = await ObserveCloudAliasesAsync(binding, subscriptions, sourceObservation, collectorLease, ct).ConfigureAwait(false);
                    return subscriptions;
                },
                (start, content, ct) => CollectDayAsync(binding, collectorLease, start, now, sourceObservation, content, aliasBatch, ct), token).ConfigureAwait(false);
            var failed = summary.Value<int>("FailedWindowCount");
            return new DosResult(failed == 0 ? 1 : 0, summary, failed == 0 ? "" : "CloudCollectionWindowFailed");
        }

        /// <summary>
        /// 固定两日采集的实际编排接缝，生产 CollectAsync 直接调用；不暴露给 V8 / MCP。
        /// 回调只由可信绑定构造，测试可替换 I/O 以核验取消发生的位置和原签名租约写入顺序。
        /// </summary>
        internal static async Task<JObject> CollectWindowBatchAsync(DateTimeOffset now, string sourceBinding,
            JObject sourceObservation, JObject previous, Func<JObject, CancellationToken, Task> saveProgress,
            Func<DateTimeOffset, CancellationToken, Task<JObject>> collectSdk,
            Func<CancellationToken, Task<JObject>> readSubscriptions,
            Func<DateTimeOffset, JObject, CancellationToken, Task<JObject>> collectCloudDay, CancellationToken token)
        {
            if (sourceObservation?.Value<string>("ConfiguredSourceBinding") != sourceBinding
                || !PublicResourceOffloadProtocol.Hash(sourceBinding)) throw new InvalidOperationException("CloudCollectionSourceBindingChanged");
            var starts = PublicResourceCloudCollectionPolicy.WindowStarts(now,
                previous?.Value<string>("ConfiguredSourceBinding") == sourceBinding ? previous.Value<long?>("NextWindowStartUtc") : null);
            var windows = new JArray(starts.Select(start => new JObject {
                ["WindowStartUtc"] = start.ToUnixTimeSeconds(), ["WindowEndUtc"] = start.AddDays(1).ToUnixTimeSeconds(),
                ["State"] = "PendingCollection" }));
            JObject subscriptions = null;
            string subscriptionError = null;
            var subscriptionAttempted = false;
            for (var index = 0; index < starts.Length; index++)
            {
                token.ThrowIfCancellationRequested();
                // 日期单元的第一个 I/O 必须是签名游标写入。SDK 扫描也可能耗尽共享预算，
                // 不能等它或云订阅读完后才轮替，否则下一轮会永远从同一慢日重来。
                await saveProgress(CollectionWindowsSnapshot(windows, sourceObservation, starts[1 - index]), token).ConfigureAwait(false);
                JObject sdk = null;
                try
                {
                    sdk = await collectSdk(starts[index], token).ConfigureAwait(false);
                    token.ThrowIfCancellationRequested();
                    // 每轮只读取一次订阅；失败不提前终止另一日的独立 SDK 资格采集。
                    if (!subscriptionAttempted)
                    {
                        subscriptionAttempted = true;
                        try { subscriptions = await readSubscriptions(token).ConfigureAwait(false); }
                        catch (OperationCanceledException) { throw; }
                        catch (Exception error) { subscriptionError = CollectionErrorCode(error); }
                    }
                    token.ThrowIfCancellationRequested();
                    if (subscriptionError != null) throw new InvalidOperationException(subscriptionError);
                    windows[index] = await collectCloudDay(starts[index], subscriptions, token).ConfigureAwait(false);
                    ((JObject)windows[index])["SdkPrecollectionCompleted"] = true;
                }
                catch (OperationCanceledException) { throw; }
                catch (Exception error)
                {
                    windows[index] = new JObject { ["WindowStartUtc"] = starts[index].ToUnixTimeSeconds(),
                        ["WindowEndUtc"] = starts[index].AddDays(1).ToUnixTimeSeconds(), ["State"] = "CollectionFailed",
                        ["ErrorCode"] = CollectionErrorCode(error), ["SdkPrecollectionCompleted"] = sdk != null,
                        ["SdkCollection"] = sdk?.DeepClone() };
                }
                await saveProgress(CollectionWindowsSnapshot(windows, sourceObservation, starts[1 - index]), token).ConfigureAwait(false);
            }
            return CollectionWindowsSnapshot(windows, sourceObservation, starts[0]);
        }

        private static string CollectionErrorCode(Exception error) => error is InvalidOperationException
            && error.Message.Length <= 128 && SafeCode(error.Message) ? error.Message : "CloudCollectionFailed";

        private static void RequireCollectionSourceBinding(Binding binding, JObject observation)
        {
            if (observation?.Value<string>("ConfiguredSourceBinding") != GenericSourceBinding(binding))
                throw new InvalidOperationException("CloudCollectionSourceBindingChanged");
        }

        private static JObject CollectionWindowSummary(JObject window)
        {
            // Pending / Failed 没有的统计值保持 null；不以 0 冒充已读取的空结果。
            var generic = window["GenericCollection"] as JObject;
            var sdk = window["SdkCollection"] as JObject;
            return new JObject {
                ["WindowStartUtc"] = window["WindowStartUtc"]?.DeepClone(),
                ["WindowEndUtc"] = window["WindowEndUtc"]?.DeepClone(),
                ["State"] = window["State"]?.DeepClone(), ["ErrorCode"] = window["ErrorCode"]?.DeepClone(),
                ["CloudWindowSourceBound"] = window["CloudWindowSourceBound"]?.DeepClone(),
                ["SubscribedDomains"] = window["SubscribedDomains"]?.DeepClone(), ["ReportsRead"] = window["ReportsRead"]?.DeepClone(),
                ["AliasCandidateDomainCount"] = window.SelectToken("AliasCollection.CandidateDomainCount")?.DeepClone(),
                ["AliasProbedDomainCount"] = window.SelectToken("AliasCollection.ProbedDomainCount")?.DeepClone(),
                ["AliasWindowBoundDomainCount"] = (window["CdnAliasAuthority"] as JArray)?.Count,
                ["ObservedGroups"] = window["ObservedGroups"]?.DeepClone(),
                ["QualifiedGroupCount"] = (window["QualifiedGroups"] as JArray)?.Count,
                ["UnresolvedThresholdGroupCount"] = (window["UnresolvedThresholdGroups"] as JArray)?.Count,
                ["GenericObservedObjectKeys"] = generic?["ObservedObjectKeys"]?.DeepClone(),
                ["GenericQualifiedPublicObjectKeys"] = generic?["QualifiedPublicObjectKeys"]?.DeepClone(),
                ["SdkPrecollectionCompleted"] = window["SdkPrecollectionCompleted"]?.DeepClone(),
                ["SdkObservedObjectKeys"] = sdk?["ObservedObjectKeys"]?.DeepClone(),
                ["SdkQualifiedPublicObjectKeys"] = sdk?["QualifiedPublicObjectKeys"]?.DeepClone() };
        }

        internal static JObject CollectionWindowsSnapshot(JArray windows, JObject sourceObservation, DateTimeOffset nextStart)
        {
            const int maximumBytes = 3 * 1024 * 1024;
            if (windows.Count != 2 || windows.Any(x => !(x is JObject))) throw new InvalidOperationException("TwoCollectionWindowsRequired");
            var summary = (JObject)windows.OfType<JObject>().OrderByDescending(x => x.Value<long>("WindowStartUtc")).First().DeepClone();
            summary["NextWindowStartUtc"] = nextStart.ToUnixTimeSeconds();
            // 两日列表只存固定大小的日期摘要，不再复制两份明细并重复最新日，给 Seal 的 4MiB 留余量。
            summary["WindowEvaluations"] = new JArray(windows.OfType<JObject>().Select(CollectionWindowSummary));
            summary["ConfiguredSourceBinding"] = sourceObservation["ConfiguredSourceBinding"]?.DeepClone();
            summary["SourceObservedSinceUtc"] = sourceObservation["ObservedSinceUtc"]?.DeepClone();
            summary["MaximumCompletedDays"] = 2; summary["CrossDayBytesSummed"] = false;
            summary["FailedWindowCount"] = windows.OfType<JObject>().Count(x => x.Value<string>("State") == "CollectionFailed");
            summary["PendingWindowCount"] = windows.OfType<JObject>().Count(x => x.Value<string>("State") == "PendingCollection"
                || x.Value<string>("State") == "PendingProviderReports" || x.Value<string>("State") == "CollectionFailed");
            summary["ObservationMaximumBytes"] = maximumBytes;
            summary["ObservationDetailsTruncated"] = false;
            if (Encoding.UTF8.GetByteCount(summary.ToString(Formatting.None)) > maximumBytes)
            {
                // 这里只缩小诊断明细，不更改已经独立签名的资格；保留精确总数并明确标记截断。
                foreach (var key in new[] { "QualifiedGroups", "UnresolvedThresholdGroups" })
                {
                    if (!(summary[key] is JArray rows)) continue;
                    summary[key + "Total"] = rows.Count;
                    summary[key] = new JArray(rows.Take(100).Select(x => x.DeepClone()));
                }
                summary["ObservationDetailsTruncated"] = true;
            }
            if (Encoding.UTF8.GetByteCount(summary.ToString(Formatting.None)) > maximumBytes)
                throw new InvalidOperationException("CloudCollectionSummaryTooLarge");
            return summary;
        }


        private static async Task WriteQualificationSnapshotAsync(Binding binding, string key, JObject incoming,
            IMicroiLockLease lease, CancellationToken token)
        {
            token.ThrowIfCancellationRequested();
            if (incoming.Value<string>("ConfiguredSourceBinding") != GenericSourceBinding(binding))
                throw new InvalidOperationException("CloudCollectionSourceBindingChanged");
            var previous = await ReadSignedAsync(binding, key).ConfigureAwait(false);
            if (!PublicResourceCloudCollectionPolicy.ShouldReplaceQualification(previous, incoming, DateTimeOffset.UtcNow)) return;
            await WriteSignedFencedAsync(binding, key, incoming, lease, token).ConfigureAwait(false);
        }

        private static async Task<JObject> CollectDayAsync(Binding binding, IMicroiLockLease collectorLease,
            DateTimeOffset start, DateTimeOffset now, JObject sourceObservation, JObject content, JObject aliasBatch, CancellationToken token)
        {
            var end = start.AddDays(1);
            if (!PublicResourceOffloadProtocol.CompleteDay(start, end, now)) throw new InvalidOperationException("CompleteDayRequired");
            RequireCollectionSourceBinding(binding, sourceObservation);
            var cloudWindowBound = CloudWindowSourceMatches(binding, sourceObservation, start);
            var domains = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var sub in (content["data"] as JArray ?? new JArray()).OfType<JObject>())
            {
                if (sub.Value<string>("status") != "enable"
                    || !(sub["reportId"] as JArray ?? new JArray()).Any(id => id.ToString() == "3")
                    || !DateTimeOffset.TryParse(sub.Value<string>("effectiveFrom"), CultureInfo.InvariantCulture,
                        DateTimeStyles.RoundtripKind, out var effective) || effective > start) continue;
                foreach (var domain in (sub["domains"] as JArray ?? new JArray()).Values<string>())
                    if (Uri.CheckHostName(domain ?? "") == UriHostNameType.Dns && domain.Contains('.')) domains.Add(domain);
            }
            var currentAliases = aliasBatch?["Mappings"] as JArray ?? new JArray();
            var aliasAuthority = new JArray(currentAliases.OfType<JObject>().Where(x => CloudAliasWindowMatches(x,
                GenericSourceBinding(binding), x.Value<string>("Domain"), start, end)).Select(x => new JObject {
                    ["Origin"] = x["Origin"], ["RoutingFingerprint"] = x["RoutingFingerprint"],
                    ["ConfiguredSourceBinding"] = x["ConfiguredSourceBinding"], ["ObservedSinceUtc"] = x["ObservedSinceUtc"],
                    ["LastObservedAtUtc"] = x["LastObservedAtUtc"] }));
            var totals = new Dictionary<string, JObject>(StringComparer.Ordinal);
            var reportsRead = 0;
            var genericRows = new Dictionary<string, long>(StringComparer.Ordinal);
            var snapshots = new PublicResourceCloudSnapshots(start);
            foreach (var domain in cloudWindowBound ? domains.OrderBy(x => x, StringComparer.Ordinal).Take(50) : Enumerable.Empty<string>())
            {
                token.ThrowIfCancellationRequested();
                // Do not fetch reports which cannot be attributed this run. An alias
                // must have a fresh native proof covering this entire completed day.
                var primary = PublicResourceOffloadProtocol.HttpsOrigin(binding.Config.Value<string>("FileServer"));
                if ((primary == null || new Uri(primary).Host != domain.ToLowerInvariant())
                    && !currentAliases.OfType<JObject>().Any(x => CloudAliasWindowMatches(x, GenericSourceBinding(binding), domain.ToLowerInvariant(), start, end))) continue;
                await Task.Delay(TimeSpan.FromMilliseconds(400), token).ConfigureAwait(false);
                var report = await CloudReadAsync(binding, "DescribeCdnReport", new Dictionary<string, string>
                {
                    ["ReportId"] = "3", ["DomainName"] = domain, ["HttpCode"] = "2xx",
                    ["StartTime"] = start.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture),
                    ["EndTime"] = end.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture)
                }, token).ConfigureAwait(false);
                var blocks = Content(report["Content"])["data"] as JArray;
                if (blocks == null || blocks.Count == 0) continue;
                foreach (var block in blocks.OfType<JObject>())
                {
                    if (block.SelectToken("deliver.report.title")?.ToString() != "TopUrlByTraf") continue;
                    reportsRead++;
                    foreach (var row in (block["data"] as JArray ?? new JArray()).OfType<JObject>())
                    {
                        // 历史 CDN URL 本身不含源桶；首次看到当前绑定以前的整日只展示为不可归属。
                        // 换源后重新等完整窗口，不把旧域名统计补签成新桶流量。
                        if (!cloudWindowBound) continue;
                        if (!GenericCloudKey(binding, row.Value<string>("url"), domain, start, currentAliases, out var publicKey)) continue;
                        var confirmed = Number(row, "traf");
                        if (confirmed < 0) continue;
                        var bytes = snapshots.Add(domain, publicKey, confirmed, out var firstSnapshot);
                        genericRows[publicKey] = checked((genericRows.TryGetValue(publicKey, out var previous) ? previous : 0) + bytes);
                        if (!TryReportApplication(row.Value<string>("url"), domain, out var tenant, out var app)) continue;
                        var key = tenant + "|" + app;
                        if (!totals.TryGetValue(key, out var aggregate))
                        {
                            aggregate = new JObject { ["SourceTenant"] = tenant, ["AppKey"] = app,
                                ["ConfirmedBytesLowerBound"] = 0L, ["MatchedUrls"] = 0 };
                            totals.Add(key, aggregate);
                        }
                        aggregate["ConfirmedBytesLowerBound"] = checked(aggregate.Value<long>("ConfirmedBytesLowerBound") + bytes);
                        if (firstSnapshot) aggregate["MatchedUrls"] = aggregate.Value<int>("MatchedUrls") + 1;
                    }
                }
            }
            RequireCollectionSourceBinding(binding, sourceObservation);
            var genericCollection = await CollectGenericObjectsAsync(binding, start, end, genericRows, collectorLease, token, aliasAuthority).ConfigureAwait(false);
            var qualified = new JArray(); var unresolved = new JArray();
            await MergeSdkDayAsync(binding, start, totals).ConfigureAwait(false);
            foreach (var pair in totals)
            {
                var item = pair.Value;
                if (!PublicResourceOffloadProtocol.ReachedThreshold(item.Value<long>("ConfirmedBytesLowerBound"),
                        binding.Config.Value<decimal?>("FileServerBakThresholdGiB"))) continue;
                var tenant = item.Value<string>("SourceTenant"); var app = item.Value<string>("AppKey");
                // 在晋级前解析当前公开清单，拒绝报表中不能归属到当前受管应用的路径。
                try { await SourceSnapshotAsync(binding, tenant, app, token).ConfigureAwait(false); }
                catch (Exception error)
                {
                    unresolved.Add(new JObject { ["SourceTenant"] = tenant, ["AppKey"] = app,
                        ["ConfirmedBytesLowerBound"] = item["ConfirmedBytesLowerBound"],
                        ["Blocker"] = error is InvalidOperationException && SafeCode(error.Message) ? error.Message : "PublicAuthorityUnavailable" });
                    continue;
                }
                RequireCollectionSourceBinding(binding, sourceObservation);
                item["Contract"] = PublicResourceOffloadProtocol.Contract;
                item["ConfiguredSourceBinding"] = GenericSourceBinding(binding);
                item["Metric"] = "CdnAndObservedDirectOssSdkResponseBytesLowerBound";
                item["WindowStartUtc"] = start.ToUnixTimeSeconds(); item["WindowEndUtc"] = end.ToUnixTimeSeconds();
                item["Complete24HourInterval"] = true; item["AllDeliveryCoverageClaimed"] = false;
                item["CdnAliasAuthority"] = aliasAuthority.DeepClone();
                item["CollectedAtUtc"] = now.ToUnixTimeSeconds(); item["QualificationState"] = "ThresholdConfirmed";
                await WriteQualificationSnapshotAsync(binding, QualificationKey(binding, tenant, app), item, collectorLease, token).ConfigureAwait(false);
                await binding.Redis.SetAddAsync(RootKey(binding) + "groups", GroupIndexEntry(tenant, app)).ConfigureAwait(false);
                qualified.Add(item.DeepClone());
            }
            var observation = new JObject { ["WindowStartUtc"] = start.ToUnixTimeSeconds(), ["WindowEndUtc"] = end.ToUnixTimeSeconds(),
                ["CloudWindowSourceBound"] = cloudWindowBound, ["SourceObservedSinceUtc"] = sourceObservation["ObservedSinceUtc"],
                ["CdnAliasAuthority"] = aliasAuthority, ["AliasCollection"] = new JObject {
                    ["CandidateDomainCount"] = aliasBatch?["CandidateDomainCount"], ["ProbedDomainCount"] = aliasBatch?["ProbedDomainCount"],
                    ["MaximumProbesPerCollection"] = aliasBatch?["MaximumProbesPerCollection"], ["NextDomainIndex"] = aliasBatch?["NextDomainIndex"],
                    ["Observations"] = aliasBatch?["Observations"]?.DeepClone(), ["AllDomainsCovered"] = false },
                ["SubscribedDomains"] = domains.Count, ["ReportsRead"] = reportsRead, ["QualifiedGroups"] = qualified, ["GenericCollection"] = genericCollection,
                ["UnresolvedThresholdGroups"] = unresolved, ["ObservedGroups"] = totals.Count,
                ["EmptyReportMeansZero"] = false, ["MissingPathsMeansZero"] = false,
                ["State"] = !cloudWindowBound ? "CloudWindowSourceUnbound"
                    : reportsRead == 0 ? "PendingProviderReports" : "ObservedPositiveLowerBounds" };
            return observation;
        }

        internal static bool TryReportApplication(string url, string expectedHost, out string tenant, out string app)
        {
            tenant = null; app = null;
            if (string.IsNullOrWhiteSpace(url) || url.Length > 4096 || url.IndexOfAny(new[] { '%', '\\', '?', '#' }) >= 0
                || !Uri.TryCreate(url, UriKind.Absolute, out var uri) || (uri.Scheme != "http" && uri.Scheme != "https")
                || !string.Equals(uri.Host, expectedHost, StringComparison.OrdinalIgnoreCase) || uri.UserInfo.Length > 0) return false;
            var parts = uri.AbsolutePath.TrimStart('/').Split('/');
            if (parts.Length >= 4 && parts[1] == "micro-app") { tenant = parts[0]; app = parts[2]; }
            else if (parts.Length >= 10 && parts[0] == "microi" && parts[1] == "application-assets" && parts[2] == "v3"
                && parts[3] == "tenants" && parts[5] == "kinds" && parts[6] == "runtime" && parts[7] == "apps")
            { tenant = parts[4]; app = parts[8]; }
            return PublicResourceOffloadProtocol.Identifier(tenant, 64) && PublicResourceOffloadProtocol.Identifier(app);
        }

        private static JObject Content(JToken token)
        {
            if (token is JObject value) return value;
            return token?.Type == JTokenType.String ? JObject.Parse(token.Value<string>()) : new JObject();
        }

        private static async Task<JObject> CloudReadAsync(Binding binding, string action,
            IDictionary<string, string> parameters, CancellationToken token)
        {
            if (action != "DescribeCdnSubList" && action != "DescribeCdnReport"
                && action != "DescribeUserDomains" && action != "DescribeCdnDomainConfigs") throw new InvalidOperationException("CloudReadActionDenied");
            if (action == "DescribeUserDomains" && (parameters.Count != 3 || !parameters.ContainsKey("DomainName")
                || !parameters.TryGetValue("PageNumber", out var page) || page != "1"
                || !parameters.TryGetValue("PageSize", out var pageSize) || pageSize != "50"))
                throw new InvalidOperationException("AliasCloudParametersDenied");
            if (action == "DescribeCdnDomainConfigs" && (parameters.Count != 2 || !parameters.ContainsKey("DomainName")
                || !parameters.TryGetValue("FunctionNames", out var functions) || functions != PublicResourceAliasOriginPolicy.FunctionNames))
                throw new InvalidOperationException("AliasCloudParametersDenied");
            var settings = TenantSystemSettingsSecurity.LoadSnapshot(binding.Owner);
            string id = null, secret = null;
            foreach (var category in new[] { "Integration.Cdn.Aliyun.", "Integration.Dns.Aliyun." })
            {
                var candidateId = TenantSystemSettingsSecurity.GetText(settings, category + "AccessKeyId", "", true);
                var candidateSecret = TenantSystemSettingsSecurity.GetText(settings, category + "AccessKeySecret", "", true);
                if (string.IsNullOrWhiteSpace(candidateId) && string.IsNullOrWhiteSpace(candidateSecret)) continue;
                if (string.IsNullOrWhiteSpace(candidateId) || string.IsNullOrWhiteSpace(candidateSecret)) throw new InvalidOperationException("CloudReadCredentialsIncomplete");
                id = candidateId; secret = candidateSecret; break;
            }
            if (id == null) { id = binding.Client.OsClientModel.Value<string>("AlidnsKeyId"); secret = binding.Client.OsClientModel.Value<string>("AlidnsKeySecret"); }
            if (string.IsNullOrWhiteSpace(id) || string.IsNullOrWhiteSpace(secret)) throw new InvalidOperationException("CloudReadCredentialsMissing");
            var query = new SortedDictionary<string, string>(parameters.ToDictionary(x => x.Key, x => x.Value), StringComparer.Ordinal)
            {
                ["Action"] = action, ["Version"] = "2018-05-10", ["Format"] = "JSON", ["AccessKeyId"] = id,
                ["SignatureMethod"] = "HMAC-SHA1", ["SignatureVersion"] = "1.0", ["SignatureNonce"] = Guid.NewGuid().ToString("N"),
                ["Timestamp"] = DateTimeOffset.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture)
            };
            string Escape(string value) => Uri.EscapeDataString(value).Replace("%7E", "~");
            var canonical = string.Join("&", query.Select(pair => Escape(pair.Key) + "=" + Escape(pair.Value)));
            using var hmac = new HMACSHA1(Encoding.UTF8.GetBytes(secret + "&"));
            var signature = Convert.ToBase64String(hmac.ComputeHash(Encoding.UTF8.GetBytes("GET&%2F&" + Escape(canonical))));
            // 签名URL只存在于本次请求进程内，绝不进入异常信息、状态、日志或接口返回。
            using var response = await PublicHttp.GetAsync("https://cdn.aliyuncs.com/?" + canonical + "&Signature=" + Escape(signature),
                HttpCompletionOption.ResponseHeadersRead, token).ConfigureAwait(false);
            if (!response.IsSuccessStatusCode) throw new InvalidOperationException("CloudReportReadFailed");
            using var source = await response.Content.ReadAsStreamAsync().ConfigureAwait(false);
            using var output = new MemoryStream();
            var buffer = new byte[65536]; int length;
            while ((length = await source.ReadAsync(buffer, 0, buffer.Length, token).ConfigureAwait(false)) > 0)
            {
                if (output.Length + length > 4 * 1024 * 1024) throw new InvalidOperationException("CloudReportTooLarge");
                output.Write(buffer, 0, length);
            }
            var json = JObject.Parse(Encoding.UTF8.GetString(output.ToArray()));
            if (json["Code"] != null) throw new InvalidOperationException("CloudReportRejected");
            return json;
        }

        /// <summary>
        /// 宿主每分钟调用；共享检查点限制云查询频率并恢复已晋级公开组。按到期顺序处理，
        /// 不按每次HTTP请求复制，不创建Task.Run或额外线程，不影响现有OSS别名检查点。
        /// </summary>
        public static async Task TickAsync(CancellationToken token)
        {
            var result = await RunPumpAsync(OsClientDefault.OsClient, false, token).ConfigureAwait(false);
            if (result.Code != 1) throw new InvalidOperationException("OffloadHostedPumpFailed");
        }

        private static async Task<JObject> TickCoreAsync(Binding binding, IMicroiLockLease pumpLease, CancellationToken token)
        {
            await RestoreDurableIndexesAsync(binding,token).ConfigureAwait(false);
            binding.TickProgress = new JObject { ["Phase"] = "ReadyMaintenance" };
            var maintenance = await RefreshReadyResourcesAsync(binding, pumpLease, token).ConfigureAwait(false);
            binding.TickProgress["Maintenance"] = maintenance.DeepClone();
            binding.TickProgress["MaintenanceFailed"] = maintenance.Value<int>("Failed") > 0 || maintenance.Value<bool?>("Partial") == true;
            binding.TickProgress["Phase"] = "CloudCollection";
            var collection = await CollectDueAsync(binding, token).ConfigureAwait(false);
            binding.TickProgress["CollectorFailed"] = collection.Code != 1;
            binding.TickProgress["Phase"] = "SizeInventory";
            JObject sizeInventory;
            try { sizeInventory = await DiscoverLargeObjectsAsync(binding, pumpLease, token).ConfigureAwait(false); }
            catch (OperationCanceledException) { throw; }
            catch (Exception error) { sizeInventory = new JObject { ["State"] = "Retrying", ["ErrorCode"] = CollectionErrorCode(error) }; }
            binding.TickProgress["SizeInventory"] = sizeInventory.DeepClone();
            binding.TickProgress["SizeInventoryFailed"] = sizeInventory.Value<string>("State") == "Retrying";
            binding.TickProgress["Phase"] = "ApplicationCopy";
            var outcomes = new JArray();
            var groups = await binding.Redis.SetMembersAsync(RootKey(binding) + "groups").ConfigureAwait(false);
            var pending = new List<(string Tenant, string App, JObject State)>();
            foreach (var group in UniqueGroups(binding, groups).Take(500))
            {
                token.ThrowIfCancellationRequested();
                var state = await ReadAsync(binding, group.Tenant, group.App).ConfigureAwait(false);
                if (state?.Value<bool?>("Enabled") == false && state?.Value<bool?>("RevocationPending") != true || state?.Value<long?>("RetryAtUtc") > DateTimeOffset.UtcNow.ToUnixTimeSeconds()) continue;
                if (state != null && state.Value<long>("HealthValidUntilUtc") > DateTimeOffset.UtcNow.AddMinutes(1).ToUnixTimeSeconds()) continue;
                pending.Add((group.Tenant, group.App, state));
            }
            foreach (var item in pending.OrderBy(x => x.State?.Value<long>("UpdatedAtUtc") ?? 0).Take(20))
            {
                await pumpLease.EnsureHeldAsync().ConfigureAwait(false);
                var result = await PrepareAsync(binding, item.Tenant, item.App, false, token).ConfigureAwait(false);
                var state = result.Data == null ? null : JObject.FromObject(result.Data);
                outcomes.Add(new JObject { ["SourceTenant"] = item.Tenant, ["AppKey"] = item.App,
                    ["State"] = state?["State"]?.DeepClone(), ["LastErrorCode"] = state?["LastErrorCode"]?.DeepClone(),
                    ["Succeeded"] = result.Code == 1 && string.IsNullOrEmpty(state?.Value<string>("LastErrorCode")) });
                await pumpLease.EnsureHeldAsync().ConfigureAwait(false);
            }
            binding.TickProgress["Phase"] = "ArchiveCopy";
            var archives = await ArchiveTickAsync(binding,pumpLease,token).ConfigureAwait(false);
            binding.TickProgress["Phase"] = "ObjectCopy";
            var genericOutcomes = await GenericTickAsync(binding, pumpLease, token).ConfigureAwait(false);
            return new JObject { ["Maintenance"] = maintenance, ["MaintenanceFailed"] = maintenance.Value<int>("Failed") > 0 || maintenance.Value<bool?>("Partial") == true,
                ["HistoricalAssets"] = archives, ["GenericObjects"] = genericOutcomes,
                ["FailedGenericObjects"] = genericOutcomes.OfType<JObject>().Count(x => !string.IsNullOrEmpty(x.Value<string>("LastErrorCode"))),
                ["State"] = "PumpCompleted", ["SizeInventory"] = sizeInventory, ["CollectorFailed"] = collection.Code != 1,
                ["SizeInventoryFailed"] = sizeInventory.Value<string>("State") == "Retrying",
                ["Collector"] = collection.Data == null ? null : JObject.FromObject(collection.Data),
                ["AttemptedGroups"] = outcomes.Count,
                ["FailedGroups"] = outcomes.OfType<JObject>().Count(x => x.Value<bool>("Succeeded") != true),
                ["Groups"] = outcomes, ["AllResourcesReady"] = false };
        }

        private static async Task<JObject> ReadSignedAsync(Binding binding, string key)
        {
            var wire = await binding.Redis.StringGetAsync(key).ConfigureAwait(false);
            return wire.HasValue ? PublicResourceOffloadProtocol.Open(wire.ToString(), binding.Owner, binding.SigningSecret) : null;
        }
        private static async Task<JObject> RuntimeStatusAsync(Binding binding) => new JObject
        {
            ["Protocol"] = PublicResourceOffloadProtocol.Contract,
            ["Collector"] = await ReadSignedAsync(binding, RootKey(binding) + "collector-state").ConfigureAwait(false),
            ["LastCollection"] = await ReadSignedAsync(binding, RootKey(binding) + "last-collection").ConfigureAwait(false),
            ["Groups"] = await ListSafeAsync(binding).ConfigureAwait(false),
            ["GenericObjects"] = await GenericListAsync(binding).ConfigureAwait(false),
            ["HistoricalAssets"] = await ArchiveListAsync(binding).ConfigureAwait(false),
            ["SchedulerHandoff"] = await ReadDurableAsync(binding,"control:scheduler-handoff").ConfigureAwait(false)
                ?? await ReadSignedAsync(binding, RootKey(binding) + "scheduler-handoff").ConfigureAwait(false),
            ["LegacyControlMigration"] = await ReadDurableAsync(binding,LegacyMigrationKey).ConfigureAwait(false),
            ["SourceObservation"] = await ReadDurableAsync(binding,"control:source-observation-v1").ConfigureAwait(false),
            ["LastPump"] = await ReadSignedAsync(binding, RootKey(binding) + "last-pump").ConfigureAwait(false)
        };
    }
}
