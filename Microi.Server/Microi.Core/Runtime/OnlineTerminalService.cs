using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Caching.Memory;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public static class OnlineTerminalService
    {
        private const string TokenConnectionPrefix = "token:";
        internal static readonly TimeSpan ActivityRefreshInterval = TimeSpan.FromSeconds(30);
        private static readonly TimeSpan ActivityRetryInterval = TimeSpan.FromSeconds(5);
        private static readonly ActivityWindow RequestActivity = new(TimeProvider.System);

        public static async Task TrackConnectedAsync(
            string osClient,
            JObject currentUser,
            string connectionId,
            HttpContext httpContext,
            IEnumerable<Claim> claims,
            string groupName,
            string otherInfo,
            string deviceClientId,
            string token)
        {
            if (osClient.DosIsNullOrWhiteSpace() || currentUser == null || connectionId.DosIsNullOrWhiteSpace())
            {
                return;
            }

            var userId = currentUser["Id"]?.Val<string>() ?? "";
            if (userId.DosIsNullOrWhiteSpace())
            {
                return;
            }

            var cache = MicroiEngine.CacheTenant.Cache(osClient);
            var clientModel = OsClientExtend.GetClient(osClient);
            var onlineKey = GetOnlineHashKey(osClient);
            var chatKey = GetChatOnlineKey(osClient, userId);
            var clientInfo = await cache.GetAsync<ClientInfo>(chatKey).ConfigureAwait(false)
                             ?? cache.HashGet<ClientInfo>(onlineKey, userId)
                             ?? new ClientInfo
                             {
                                 UserId = userId,
                                 ConnectedTime = DateTime.Now,
                             };

            var name = currentUser["Name"]?.Val<string>() ?? "";
            var account = currentUser["Account"]?.Val<string>() ?? "";
            var avatar = currentUser["Avatar"]?.Val<string>() ?? "";
            var level = currentUser["Level"]?.Val<int>() ?? 0;
            var clientType = claims?.FirstOrDefault(d => d.Type == "ClientType")?.Value;
            var did = claims?.FirstOrDefault(d => d.Type == "Did")?.Value;
            var claimIp = claims?.FirstOrDefault(d => d.Type == "IP")?.Value;
            var ip = httpContext?.Connection?.RemoteIpAddress?.ToString();
            if (ip.DosIsNullOrWhiteSpace())
            {
                ip = claimIp;
            }

            clientInfo.UserId = userId;
            clientInfo.UserName = name.DosIsNullOrWhiteSpace() ? account : name;
            clientInfo.Account = account;
            clientInfo.Level = level;
            clientInfo.UserAvatar = avatar;
            clientInfo.GroupName = groupName;
            clientInfo.OtherInfo = otherInfo;
            clientInfo.Ip = ip;
            clientInfo.DeviceClientId = deviceClientId;
            clientInfo.LastConnectionId = connectionId;
            clientInfo.ConnectionIds ??= new List<string>();
            clientInfo.ConnectionIds.Remove(connectionId);
            clientInfo.ConnectionIds.Insert(0, connectionId);
            clientInfo.ConnectionIds = clientInfo.ConnectionIds.Take(20).ToList();
            clientInfo.Terminals ??= new List<ClientTerminalInfo>();
            RemoveNullTerminals(clientInfo);
            var tokenHash = HashToken(token);
            var clientTypeValue = clientType.DosIsNullOrWhiteSpace("PC");
            var didValue = did.DosIsNullOrWhiteSpace(deviceClientId.DosIsNullOrWhiteSpace("Empty"));
            if (!tokenHash.DosIsNullOrWhiteSpace())
            {
                clientInfo.Terminals.RemoveAll(d => string.Equals(d.TokenHash, tokenHash, StringComparison.OrdinalIgnoreCase));
            }
            clientInfo.Terminals.RemoveAll(d => d.ConnectionId == connectionId);
            clientInfo.Terminals.Insert(0, new ClientTerminalInfo
            {
                ConnectionId = connectionId,
                DeviceClientId = deviceClientId,
                ClientType = clientTypeValue,
                Did = didValue,
                Ip = ip,
                UserAgent = httpContext?.Request?.Headers["User-Agent"].ToString() ?? "",
                OtherInfo = otherInfo,
                TokenHash = tokenHash,
                ConnectedTime = DateTime.Now,
                LastActiveTime = DateTime.Now,
            });
            NormalizeTerminalList(clientInfo, clientModel);

            await SaveClientInfoAsync(cache, osClient, clientInfo).ConfigureAwait(false);
            await NotifyOnlineChangedAsync(osClient, clientInfo.UserId).ConfigureAwait(false);
        }

        public static async Task TrackDisconnectedAsync(string osClient, string userId, string connectionId)
        {
            if (osClient.DosIsNullOrWhiteSpace() || userId.DosIsNullOrWhiteSpace() || connectionId.DosIsNullOrWhiteSpace())
            {
                return;
            }

            var cache = MicroiEngine.CacheTenant.Cache(osClient);
            var clientInfo = await cache.GetAsync<ClientInfo>(GetChatOnlineKey(osClient, userId)).ConfigureAwait(false)
                             ?? cache.HashGet<ClientInfo>(GetOnlineHashKey(osClient), userId);
            if (clientInfo == null)
            {
                return;
            }

            clientInfo.ConnectionIds ??= new List<string>();
            clientInfo.Terminals ??= new List<ClientTerminalInfo>();
            RemoveNullTerminals(clientInfo);
            clientInfo.ConnectionIds.Remove(connectionId);
            clientInfo.Terminals.RemoveAll(d => d.ConnectionId == connectionId);
            if (clientInfo.LastConnectionId == connectionId)
            {
                clientInfo.LastConnectionId = clientInfo.ConnectionIds.FirstOrDefault();
            }

            if (clientInfo.ConnectionIds.Count == 0 && clientInfo.Terminals.Count == 0)
            {
                await cache.RemoveAsync(GetChatOnlineKey(osClient, userId)).ConfigureAwait(false);
                cache.HashDelete(GetOnlineHashKey(osClient), userId);
            }
            else
            {
                await SaveClientInfoAsync(cache, osClient, clientInfo).ConfigureAwait(false);
            }

            await NotifyOnlineChangedAsync(osClient, userId).ConfigureAwait(false);
        }

        public static Task TrackTokenActiveAsync(
            string osClient,
            CurrentToken tokenModel,
            TokensModel activeTokenEntry,
            HttpContext httpContext,
            IEnumerable<Claim> claims,
            string requestToken) =>
            TrackTokenActivityAsync(osClient, tokenModel, httpContext, claims, requestToken, RequestActivity);

        internal static async Task TrackTokenActivityAsync(
            string osClient,
            CurrentToken tokenModel,
            HttpContext httpContext,
            IEnumerable<Claim> claims,
            string requestToken,
            ActivityWindow window)
        {
            using var latencyMeasurement = Dos.Common.RequestLatencyObservation.Measure(Dos.Common.RequestLatencyObservation.Part.OnlineTerminal);
            var userId = tokenModel?.CurrentUser?["Id"]?.Val<string>();
            if (osClient.DosIsNullOrWhiteSpace() || userId.DosIsNullOrWhiteSpace() || requestToken.DosIsNullOrWhiteSpace())
            {
                return;
            }

            requestToken = requestToken.Trim();
            if (requestToken.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase))
            {
                requestToken = requestToken.Substring(7).Trim();
            }
            // jti 来自请求已经验签的令牌。旧令牌可用摘要去重，本机窗口不保存原始令牌。
            var tokenId = claims?.FirstOrDefault(d => d.Type == "jti")?.Value;
            if (tokenId.DosIsNullOrWhiteSpace()) tokenId = HashToken(requestToken);
            if (tokenId.DosIsNullOrWhiteSpace()) return;
            var activity = window.TryStart((osClient, userId, tokenId));
            if (activity == null) return;

            var completed = false;
            var nextDelay = ActivityRefreshInterval;
            try
            {
                var clientModel = OsClientExtend.GetClient(osClient);
                // 窗口只减少本机尝试。实际写入与续签、吊销用同一把锁，并重读共享会话和最后活动时间。
                var result = await WithLoginSessionLockAsync(osClient, userId, async (cache, key) =>
                {
                    var latest = await cache.GetAsync<CurrentToken>(key).ConfigureAwait(false);
                    var activeTokens = GetActiveTokenEntries(latest, clientModel);
                    PersistPrunedLoginTokens(cache, osClient, key, latest, activeTokens);
                    var current = activeTokens.Find(d => string.Equals(d.Token, requestToken, StringComparison.Ordinal));
                    if (current == null || latest.CurrentUser == null) return;

                    var chatKey = GetChatOnlineKey(osClient, userId);
                    var clientInfo = await cache.GetAsync<ClientInfo>(chatKey).ConfigureAwait(false)
                                     ?? cache.HashGet<ClientInfo>(GetOnlineHashKey(osClient), userId);
                    var now = window.GetLocalNow();
                    var tokenHash = HashToken(requestToken);
                    var lastSample = clientInfo?.Terminals?.Find(d => d?.TokenHash == tokenHash)?.LastHttpActivityTime ?? default;
                    var age = now - lastSample;
                    if (age >= TimeSpan.Zero && age < ActivityRefreshInterval)
                    {
                        nextDelay = ActivityRefreshInterval - age;
                        return;
                    }

                    clientInfo = MergeTokenModelIntoClientInfo(clientInfo, latest, activeTokens);
                    var terminal = clientInfo?.Terminals?.Find(d => d?.TokenHash == tokenHash);
                    if (terminal == null) return;

                    var claimIp = claims?.FirstOrDefault(d => d.Type == "IP")?.Value;
                    var requestIp = httpContext?.Connection?.RemoteIpAddress?.ToString().DosIsNullOrWhiteSpace(claimIp) ?? claimIp;
                    var requestDid = httpContext?.Request?.Headers["did"].ToString();
                    var claimDid = claims?.FirstOrDefault(d => d.Type == "Did")?.Value;
                    var userAgent = httpContext?.Request?.Headers["User-Agent"].ToString();
                    var did = current.Did.DosIsNullOrWhiteSpace(requestDid.DosIsNullOrWhiteSpace(claimDid.DosIsNullOrWhiteSpace("Empty")));
                    clientInfo.Level = latest.CurrentUser["Level"]?.Val<int>() ?? 0;
                    clientInfo.Ip = requestIp;
                    terminal.ClientType = current.ClientType.DosIsNullOrWhiteSpace(
                        claims?.FirstOrDefault(d => d.Type == "ClientType")?.Value.DosIsNullOrWhiteSpace("PC") ?? "PC");
                    terminal.Did = did;
                    terminal.DeviceClientId = terminal.DeviceClientId.DosIsNullOrWhiteSpace(IsMeaningfulDid(did) ? did : "");
                    terminal.Ip = current.IP.DosIsNullOrWhiteSpace(requestIp.DosIsNullOrWhiteSpace(terminal.Ip));
                    terminal.UserAgent = userAgent.DosIsNullOrWhiteSpace(terminal.UserAgent);
                    if (now > terminal.LastActiveTime) terminal.LastActiveTime = now;
                    terminal.LastHttpActivityTime = now;
                    NormalizeTerminalList(clientInfo, clientModel);
                    await SaveClientInfoAsync(cache, osClient, clientInfo).ConfigureAwait(false);
                }, bestEffort: true).ConfigureAwait(false);
                completed = result.Code == 1;
            }
            finally
            {
                window.Finish(activity, completed ? nextDelay : ActivityRetryInterval);
            }
        }

        internal sealed class ActivityWindow(TimeProvider timeProvider) : IDisposable
        {
            private const int Capacity = 16384;
            private readonly object sync = new();
            private readonly MemoryCache attempts = new(new MemoryCacheOptions
            {
                SizeLimit = Capacity,
                ExpirationScanFrequency = ActivityRefreshInterval
            });

            internal sealed class Attempt
            {
                public long NextTimestamp = long.MaxValue;
            }

            internal Attempt TryStart((string Tenant, string User, string TokenId) key)
            {
                lock (sync)
                {
                    if (attempts.TryGetValue<Attempt>(key, out var prior)
                        && timeProvider.GetTimestamp() < Volatile.Read(ref prior.NextTimestamp)) return null;

                    // 容量用尽时仅跳过本次在线心跳，列表仍从共享登录会话生成。
                    if (prior == null && attempts.Count >= Capacity) return null;
                    var attempt = new Attempt();
                    attempts.Set(key, attempt, new MemoryCacheEntryOptions
                    {
                        Size = 1,
                        AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(1)
                    });
                    return attempts.TryGetValue<Attempt>(key, out _) ? attempt : null;
                }
            }

            internal DateTime GetLocalNow() => timeProvider.GetLocalNow().LocalDateTime;

            internal void Finish(Attempt attempt, TimeSpan delay) =>
                Volatile.Write(ref attempt.NextTimestamp,
                    timeProvider.GetTimestamp() + (long)(delay.TotalSeconds * timeProvider.TimestampFrequency));

            public void Dispose() => attempts.Dispose();
        }

        public static async Task PruneExpiredLoginTokensAsync(
            string osClient,
            string userId,
            CurrentToken tokenModel = null,
            OsClientSecret clientModel = null)
        {
            if (osClient.DosIsNullOrWhiteSpace() || userId.DosIsNullOrWhiteSpace())
            {
                return;
            }

            var cache = MicroiEngine.CacheTenant.Cache(osClient);
            clientModel ??= OsClientExtend.GetClient(osClient);
            tokenModel ??= await cache.GetAsync<CurrentToken>(GetLoginTokenKey(osClient, userId)).ConfigureAwait(false);
            // 通常请求无需清理，也无需获取分布式写锁。只有快照确有失效项时，
            // 才加锁并从 Redis 重读，避免把快速读取变成每次请求的串行写入。
            if (tokenModel?.Tokens == null
                || GetActiveTokenEntries(tokenModel, clientModel).Count == tokenModel.Tokens.Count) return;
            await WithLoginSessionLockAsync(osClient, userId, (lockedCache, key) =>
            {
                var latest = lockedCache.Get<CurrentToken>(key);
                PersistPrunedLoginTokens(lockedCache, osClient, key, latest, GetActiveTokenEntries(latest, clientModel));
                return Task.CompletedTask;
            }).ConfigureAwait(false);
        }

        public static List<object> ListOnlineUsers(string osClient)
        {
            if (osClient.DosIsNullOrWhiteSpace())
            {
                return new List<object>();
            }

            var cache = MicroiEngine.CacheTenant.Cache(osClient);
            var clientModel = OsClientExtend.GetClient(osClient);
            var users = BuildOnlineUserMap(cache, osClient);
            var indexedUsers = new HashSet<string>(users.Keys, StringComparer.OrdinalIgnoreCase);
            foreach (var key in ScanLoginTokenKeys(cache, osClient))
            {
                var userId = ExtractUserIdFromLoginTokenKey(osClient, key);
                if (userId.DosIsNullOrWhiteSpace()) continue;
                indexedUsers.Remove(userId);
                users.TryGetValue(userId, out var cached);
                users[userId] = GetOnlineUserProjection(osClient, userId, clientModel, cached, cache.Get<CurrentToken>(key));
            }
            // 扫描中途失败或历史数据仅有在线索引时，仍以该用户的共享登录会话裁决终端。
            foreach (var userId in indexedUsers)
            {
                users[userId] = GetOnlineUserProjection(
                    osClient, userId, clientModel, users[userId], cache.Get<CurrentToken>(GetLoginTokenKey(osClient, userId)));
            }
            return users.Values
                .Where(d => d != null && !d.UserId.DosIsNullOrWhiteSpace() && (d.ConnectionIds?.Count > 0 || d.Terminals?.Count > 0))
                .OrderByDescending(GetClientLastActiveTime)
                .Select(ToUserView)
                .ToList();
        }

        public static object GetUserTerminals(string osClient, string userId)
        {
            if (osClient.DosIsNullOrWhiteSpace() || userId.DosIsNullOrWhiteSpace())
            {
                return new { Terminals = new List<object>() };
            }

            var cache = MicroiEngine.CacheTenant.Cache(osClient);
            var clientModel = OsClientExtend.GetClient(osClient);
            var clientInfo = cache.Get<ClientInfo>(GetChatOnlineKey(osClient, userId))
                             ?? cache.HashGet<ClientInfo>(GetOnlineHashKey(osClient), userId);
            var tokenModel = cache.Get<CurrentToken>(GetLoginTokenKey(osClient, userId));
            clientInfo = GetOnlineUserProjection(osClient, userId, clientModel, clientInfo, tokenModel);
            return clientInfo == null
                ? new { Terminals = new List<object>() }
                : ToUserView(clientInfo);
        }

        private static Dictionary<string, ClientInfo> BuildOnlineUserMap(IMicroiCache cache, string osClient)
        {
            var result = new Dictionary<string, ClientInfo>(StringComparer.OrdinalIgnoreCase);
            var list = cache?.HashGetAllValues<ClientInfo>(GetOnlineHashKey(osClient)) ?? new List<ClientInfo>();
            foreach (var item in list)
            {
                if (item?.UserId.DosIsNullOrWhiteSpace() != false)
                {
                    continue;
                }
                result[item.UserId] = item;
            }
            return result;
        }

        private static ClientInfo GetOnlineUserProjection(
            string osClient,
            string userId,
            OsClientSecret clientModel,
            ClientInfo clientInfo,
            CurrentToken tokenModel)
        {
            var activeTokens = GetActiveTokenEntries(tokenModel, clientModel);
            var projectionChanged = RemoveInactiveTerminals(clientInfo, activeTokens, clientModel);
            if (projectionChanged || (tokenModel?.Tokens?.Count ?? 0) != activeTokens.Count)
            {
                // 读取接口不发布新投影。只有发现过期项才加锁复核，避免保存过时投影或清掉并发建立的终端。
                WithLoginSessionLockAsync(osClient, userId, (lockedCache, key) =>
                {
                    tokenModel = lockedCache.Get<CurrentToken>(key);
                    activeTokens = GetActiveTokenEntries(tokenModel, clientModel);
                    PersistPrunedLoginTokens(lockedCache, osClient, key, tokenModel, activeTokens);
                    var stored = lockedCache.Get<ClientInfo>(GetChatOnlineKey(osClient, userId))
                                 ?? lockedCache.HashGet<ClientInfo>(GetOnlineHashKey(osClient), userId);
                    if (RemoveInactiveTerminals(stored, activeTokens, clientModel))
                        SaveClientInfo(lockedCache, osClient, stored);
                    clientInfo = stored;
                    return Task.CompletedTask;
                }, bestEffort: true).GetAwaiter().GetResult();
            }

            clientInfo = MergeTokenModelIntoClientInfo(clientInfo, tokenModel, activeTokens);
            NormalizeTerminalList(clientInfo, clientModel);
            return clientInfo;
        }

        private static IEnumerable<string> ScanLoginTokenKeys(IMicroiCache cache, string osClient)
        {
            var keys = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            try
            {
                var db = cache.GetIDatabase();
                var multiplexer = db?.Multiplexer;
                if (multiplexer == null)
                {
                    return keys;
                }

                var pattern = $"{GetLoginTokenKeyPrefix(osClient)}*";
                foreach (var endpoint in multiplexer.GetEndPoints())
                {
                    var server = multiplexer.GetServer(endpoint);
                    if (server == null || !server.IsConnected)
                    {
                        continue;
                    }

                    foreach (var key in server.Keys(db.Database, pattern, pageSize: 1000))
                    {
                        var keyText = key.ToString();
                        if (!keyText.DosIsNullOrWhiteSpace())
                        {
                            keys.Add(keyText);
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                MicroiEngine.QueueSystemLog(osClient, "OnlineTerminal", "LoginTokenScanFailed", "扫描登录 Token 缓存失败", ex.ToString(), 2);
            }
            return keys;
        }

        private static string ExtractUserIdFromLoginTokenKey(string osClient, string key)
        {
            var prefix = GetLoginTokenKeyPrefix(osClient);
            if (key.DosIsNullOrWhiteSpace() || !key.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
            {
                return "";
            }
            return key.Substring(prefix.Length);
        }

        private static List<TokensModel> GetActiveTokenEntries(CurrentToken tokenModel, OsClientSecret clientModel)
        {
            return tokenModel?.Tokens?
                .Where(d => d != null
                            && string.Equals(d.AuthVersion, DiyToken.CurrentAuthVersion, StringComparison.Ordinal)
                            && !d.Token.DosIsNullOrWhiteSpace()
                            && IsTokenEntryStillActive(d, clientModel))
                .ToList() ?? new List<TokensModel>();
        }

        private static ClientInfo MergeTokenModelIntoClientInfo(
            ClientInfo clientInfo,
            CurrentToken tokenModel,
            List<TokensModel> activeTokens)
        {
            if (tokenModel?.CurrentUser == null || activeTokens == null || activeTokens.Count == 0)
            {
                return clientInfo;
            }

            var currentUser = tokenModel.CurrentUser;
            var userId = currentUser["Id"]?.Val<string>() ?? clientInfo?.UserId ?? "";
            if (userId.DosIsNullOrWhiteSpace())
            {
                return clientInfo;
            }

            clientInfo ??= new ClientInfo
            {
                UserId = userId,
                ConnectedTime = DateTime.Now,
            };
            clientInfo.UserId = userId;
            clientInfo.UserName = (currentUser["Name"]?.Val<string>() ?? "").DosIsNullOrWhiteSpace(currentUser["Account"]?.Val<string>() ?? "");
            clientInfo.Account = currentUser["Account"]?.Val<string>() ?? clientInfo.Account;
            clientInfo.Level = currentUser["Level"]?.Val<int>() ?? clientInfo.Level;
            clientInfo.UserAvatar = currentUser["Avatar"]?.Val<string>() ?? clientInfo.UserAvatar;
            clientInfo.Terminals ??= new List<ClientTerminalInfo>();
            RemoveNullTerminals(clientInfo);

            var activeHashes = activeTokens
                .Select(d => HashToken(d.Token))
                .Where(d => !d.DosIsNullOrWhiteSpace())
                .ToHashSet(StringComparer.OrdinalIgnoreCase);
            clientInfo.Terminals.RemoveAll(d =>
                IsTokenConnectionId(d.ConnectionId)
                && !d.TokenHash.DosIsNullOrWhiteSpace()
                && !activeHashes.Contains(d.TokenHash));

            foreach (var tokenEntry in activeTokens)
            {
                UpsertTokenTerminal(clientInfo, tokenEntry);
            }

            return clientInfo;
        }

        private static void UpsertTokenTerminal(ClientInfo clientInfo, TokensModel tokenEntry)
        {
            var tokenHash = HashToken(tokenEntry?.Token);
            if (clientInfo == null || tokenEntry == null || tokenHash.DosIsNullOrWhiteSpace())
            {
                return;
            }

            var clientType = tokenEntry.ClientType.DosIsNullOrWhiteSpace("PC");
            var did = tokenEntry.Did.DosIsNullOrWhiteSpace("Empty");
            var ip = tokenEntry.IP.DosIsNullOrWhiteSpace(clientInfo.Ip);
            var lastActiveTime = tokenEntry.UpdateTime == default ? tokenEntry.CreateTime : tokenEntry.UpdateTime;
            if (lastActiveTime == default)
            {
                lastActiveTime = DateTime.Now;
            }

            var liveTerminal = clientInfo.Terminals.FirstOrDefault(d =>
                !IsTokenConnectionId(d.ConnectionId)
                && string.Equals(d.TokenHash, tokenHash, StringComparison.OrdinalIgnoreCase));
            if (liveTerminal != null)
            {
                liveTerminal.DeviceClientId = liveTerminal.DeviceClientId.DosIsNullOrWhiteSpace(IsMeaningfulDid(did) ? did : "");
                liveTerminal.ClientType = clientType;
                liveTerminal.Did = did;
                liveTerminal.Ip = ip.DosIsNullOrWhiteSpace(liveTerminal.Ip);
                liveTerminal.TokenHash = tokenHash;
                if (lastActiveTime > liveTerminal.LastActiveTime) liveTerminal.LastActiveTime = lastActiveTime;
                return;
            }

            var connectionId = GetTokenConnectionId(tokenHash);
            var tokenTerminal = clientInfo.Terminals.FirstOrDefault(d => d.ConnectionId == connectionId);
            if (tokenTerminal == null)
            {
                tokenTerminal = new ClientTerminalInfo
                {
                    ConnectionId = connectionId,
                    ConnectedTime = tokenEntry.CreateTime == default ? DateTime.Now : tokenEntry.CreateTime,
                };
                clientInfo.Terminals.Insert(0, tokenTerminal);
            }

            tokenTerminal.DeviceClientId = IsMeaningfulDid(did) ? did : tokenTerminal.DeviceClientId;
            tokenTerminal.ClientType = clientType;
            tokenTerminal.Did = did;
            tokenTerminal.Ip = ip;
            tokenTerminal.TokenHash = tokenHash;
            if (lastActiveTime > tokenTerminal.LastActiveTime) tokenTerminal.LastActiveTime = lastActiveTime;
        }

        public static async Task<DosResult> KickTerminalAsync(string osClient, JObject operatorUser, string targetUserId, string connectionId)
        {
            var operatorUserId = operatorUser?["Id"]?.Val<string>() ?? "";
            var operatorLevel = operatorUser?["Level"]?.Val<int>() ?? 0;
            if (operatorUserId.DosIsNullOrWhiteSpace())
            {
                return new DosResult(1001, null, "登录身份已过期");
            }
            if (targetUserId.DosIsNullOrWhiteSpace())
            {
                targetUserId = operatorUserId;
            }
            if (operatorUserId != targetUserId && operatorLevel < 9999)
            {
                return new DosResult(0, null, "无权踢掉其它用户终端");
            }
            if (connectionId.DosIsNullOrWhiteSpace())
            {
                return new DosResult(0, null, "连接Id不能为空");
            }

            var cache = MicroiEngine.CacheTenant.Cache(osClient);
            var clientInfo = await cache.GetAsync<ClientInfo>(GetChatOnlineKey(osClient, targetUserId)).ConfigureAwait(false)
                             ?? cache.HashGet<ClientInfo>(GetOnlineHashKey(osClient), targetUserId);
            var targetTerminal = clientInfo?.Terminals?.Find(d => d?.ConnectionId == connectionId);
            var wasProjected = targetTerminal != null;
            var isTokenConnection = IsTokenConnectionId(connectionId);
            if (isTokenConnection && targetTerminal == null && connectionId.Length == TokenConnectionPrefix.Length + 64)
            {
                // 登录后的首个 HTTP 请求可能还未建立在线投影。下线使用共享令牌，不依赖列表先写缓存。
                targetTerminal = new ClientTerminalInfo
                {
                    ConnectionId = connectionId,
                    TokenHash = connectionId.Substring(TokenConnectionPrefix.Length)
                };
            }
            if (targetTerminal == null && clientInfo?.ConnectionIds?.Contains(connectionId) != true)
            {
                return new DosResult(0, null, "未找到该终端连接");
            }

            if (targetTerminal?.TokenHash.DosIsNullOrWhiteSpace() == false)
            {
                var removed = await RemoveLoginTokenAsync(osClient, targetUserId, targetTerminal.TokenHash).ConfigureAwait(false);
                if (!removed && isTokenConnection && !wasProjected)
                    return new DosResult(0, null, "该终端已离线");
            }
            if (!isTokenConnection)
            {
                await SendForceLogoutAsync(connectionId, "该终端已被管理员下线，请重新登录。").ConfigureAwait(false);
            }

            if (clientInfo != null)
            {
                clientInfo.ConnectionIds?.Remove(connectionId);
                clientInfo.Terminals?.RemoveAll(d => d?.ConnectionId == connectionId);
                if (clientInfo.LastConnectionId == connectionId)
                    clientInfo.LastConnectionId = clientInfo.ConnectionIds?.FirstOrDefault();
                await SaveClientInfoAsync(cache, osClient, clientInfo).ConfigureAwait(false);
            }

            await NotifyOnlineChangedAsync(osClient, targetUserId).ConfigureAwait(false);
            return new DosResult(1, null, "已踢掉该终端");
        }

        /// <summary>仅注销当前请求对应终端，保留同一用户的其它设备登录态。</summary>
        public static async Task<DosResult> LogoutCurrentTokenAsync(CurrentToken currentToken, string requestToken)
        {
            requestToken = (requestToken ?? "").Trim();
            if (requestToken.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase)) requestToken = requestToken.Substring(7).Trim();
            var osClient = currentToken?.OsClient;
            var user = currentToken?.CurrentUser;
            var userId = user?["Id"].Val<string>();
            if (osClient.DosIsNullOrWhiteSpace() || userId.DosIsNullOrWhiteSpace() || requestToken.DosIsNullOrWhiteSpace())
                return new DosResult(1001, null, "登录身份已过期");

            var entry = currentToken.Tokens?.FirstOrDefault(d => d != null && string.Equals(d.Token, requestToken, StringComparison.Ordinal));
            if (entry == null && string.Equals(currentToken.Token, requestToken, StringComparison.Ordinal))
            {
                entry = new TokensModel
                {
                    Token = requestToken,
                    CreateTime = currentToken.CreateTime,
                    UpdateTime = currentToken.UpdateTime,
                    ClientType = "Empty",
                    Did = "Empty"
                };
            }
            if (entry == null) return new DosResult(1001, null, "未找到当前终端登录态");
            var durationSeconds = Math.Max(0, (long)(DateTime.Now - entry.CreateTime).TotalSeconds);
            var clientType = entry.ClientType.DosIsNullOrWhiteSpace("Empty");
            var did = entry.Did.DosIsNullOrWhiteSpace("Empty");
            var cache = MicroiEngine.CacheTenant.Cache(osClient);
            var sessionId = DiyToken.GetLoginSessionId(requestToken);
            var removedHashes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var lockResult = await WithLoginSessionLockAsync(osClient, userId, async (lockedCache, key) =>
            {
                var latest = await lockedCache.GetAsync<CurrentToken>(key).ConfigureAwait(false);
                if (latest == null || !DiyToken.IsActiveCachedToken(latest, requestToken)) return;
                removedHashes = (latest.Tokens ?? new List<TokensModel>())
                    .Where(d => d != null && string.Equals(DiyToken.GetLoginSessionId(d.Token), sessionId, StringComparison.Ordinal))
                    .Select(d => HashToken(d.Token)).ToHashSet(StringComparer.OrdinalIgnoreCase);
                // 兼容尚未迁移成 Tokens 列表的历史顶层 Token 会话。
                if (removedHashes.Count == 0 && string.Equals(latest.Token, requestToken, StringComparison.Ordinal))
                    removedHashes.Add(HashToken(requestToken));
                latest.Tokens = DiyToken.WithoutLoginSession(latest.Tokens, requestToken);
                if (latest.Tokens.Count == 0) await lockedCache.RemoveAsync(key).ConfigureAwait(false);
                else
                {
                    latest.Token = latest.Tokens[0].Token;
                    latest.UpdateTime = DateTime.Now;
                    await lockedCache.SetAsync(key, latest).ConfigureAwait(false);
                }
            }).ConfigureAwait(false);
            if (lockResult.Code != 1) return lockResult;
            if (removedHashes.Count == 0) return new DosResult(1001, null, "未找到当前终端登录态");

            var clientInfo = await cache.GetAsync<ClientInfo>(GetChatOnlineKey(osClient, userId)).ConfigureAwait(false)
                             ?? cache.HashGet<ClientInfo>(GetOnlineHashKey(osClient), userId);
            if (clientInfo != null)
            {
                clientInfo.Terminals?.RemoveAll(d => d != null &&
                    !d.TokenHash.DosIsNullOrWhiteSpace() && removedHashes.Contains(d.TokenHash));
                if ((clientInfo.Terminals?.Count ?? 0) == 0 && (clientInfo.ConnectionIds?.Count ?? 0) == 0)
                {
                    await cache.RemoveAsync(GetChatOnlineKey(osClient, userId)).ConfigureAwait(false);
                    cache.HashDelete(GetOnlineHashKey(osClient), userId);
                }
                else await SaveClientInfoAsync(cache, osClient, clientInfo).ConfigureAwait(false);
            }

            var context = new BaseParam { OsClient = osClient, _CurrentUser = user, _ClientType = clientType, _InvokeType = InvokeType.Client.ToString() };
            var duration = UserBehaviorAudit.FormatDuration(durationSeconds);
            UserBehaviorAudit.Track(context, "Session", "Logout", "用户退出", "Session", UserBehaviorAudit.HashIdentifier(requestToken),
                $"退出登录，本次登录共计{duration}", new { Duration = duration, ClientType = clientType, Did = did }, true,
                durationSeconds, "TokenLifecycle", UserBehaviorAudit.HashIdentifier(requestToken), did,
                UserBehaviorAudit.DeterministicEventId($"session-logout|{osClient}|{UserBehaviorAudit.HashIdentifier(requestToken)}"));
            await NotifyOnlineChangedAsync(osClient, userId).ConfigureAwait(false);
            return new DosResult(1, new { DurationSeconds = durationSeconds, Duration = duration }, "退出登录成功");
        }

        /// <summary>
        /// 清除指定用户的全部终端登录信息，立即吊销其所有 Token，并向在线终端推送强制退出事件。
        /// </summary>
        public static async Task<DosResult> ClearUserLoginInfoAsync(
            string osClient,
            JObject operatorUser,
            string targetUserId,
            string reason = null)
        {
            var operatorUserId = operatorUser?["Id"]?.Val<string>() ?? "";
            var operatorLevel = operatorUser?["Level"]?.Val<int>() ?? 0;
            var isAdmin = operatorLevel >= 9999 || (operatorUser?["_IsAdmin"]?.Val<bool>() ?? false);
            if (operatorUserId.DosIsNullOrWhiteSpace())
            {
                return new DosResult(1001, null, "登录身份已过期");
            }
            if (!isAdmin)
            {
                return new DosResult(0, null, "仅系统管理员可清除用户登录信息");
            }
            if (osClient.DosIsNullOrWhiteSpace() || targetUserId.DosIsNullOrWhiteSpace())
            {
                return new DosResult(0, null, "租户和用户Id不能为空");
            }

            return await RevokeUserSessionsFromTrustedHostAsync(osClient, targetUserId, reason)
                .ConfigureAwait(false);
        }

        /// <summary>
        /// 服务端可信用户生命周期逻辑专用：吊销指定用户的全部终端会话。
        /// 该方法不暴露为 HTTP 或 V8 能力；调用方必须先完成不可伪造的服务端授权，
        /// 外部管理接口仍必须经过 ClearUserLoginInfoAsync 的管理员校验。
        /// </summary>
        public static async Task<DosResult> RevokeUserSessionsFromTrustedHostAsync(
            string osClient,
            string targetUserId,
            string reason = null)
        {
            if (osClient.DosIsNullOrWhiteSpace() || targetUserId.DosIsNullOrWhiteSpace())
            {
                return new DosResult(0, null, "租户和用户Id不能为空");
            }

            var cache = MicroiEngine.CacheTenant.Cache(osClient);
            var loginTokenKey = GetLoginTokenKey(osClient, targetUserId);
            var revokedTokenCount = 0;
            // 与 DiyToken.GetAccessToken 的写回锁一致。删除也必须排在正在进行的续签之后，
            // 否则续签可能把删除前读到的旧 Token 集合重新写回，复活已撤销会话。
            var lockResult = await MicroiEngine.Lock.ActionLockAsync(new MicroiLockParam
            {
                Key = $"{loginTokenKey}:Rotate",
                OsClient = osClient,
                Expiry = TimeSpan.FromSeconds(10),
                RetryIntervalMs = 10,
                UseExponentialBackoff = true
            }, async () =>
            {
                var tokenModel = await cache.GetAsync<CurrentToken>(loginTokenKey).ConfigureAwait(false);
                revokedTokenCount = tokenModel?.Tokens?.Count ?? (tokenModel?.Token.DosIsNullOrWhiteSpace() == false ? 1 : 0);
                // 旧 Token、轮换宽限 Token 和 RefreshToken 共同失去 Redis 事实源。
                await cache.RemoveAsync(loginTokenKey).ConfigureAwait(false);
            }).ConfigureAwait(false);
            if (lockResult.Code != 1)
            {
                return new DosResult(0, null, "用户会话撤销繁忙，请稍后重试。");
            }
            var clientInfo = await cache.GetAsync<ClientInfo>(GetChatOnlineKey(osClient, targetUserId)).ConfigureAwait(false)
                             ?? cache.HashGet<ClientInfo>(GetOnlineHashKey(osClient), targetUserId);
            var connectionIds = (clientInfo?.ConnectionIds ?? new List<string>())
                .Concat(clientInfo?.Terminals?.Select(d => d?.ConnectionId) ?? Enumerable.Empty<string>())
                .Where(d => !d.DosIsNullOrWhiteSpace() && !IsTokenConnectionId(d))
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToList();

            var logoutReason = reason.DosIsNullOrWhiteSpace("登录信息已被管理员清除，请重新登录。");
            if (RealtimePushRuntime.IsConfigured && connectionIds.Count > 0)
            {
                await RealtimePushRuntime.SendAsync(
                    connectionIds,
                    "ReceiveForceLogout",
                    new
                    {
                        Reason = logoutReason,
                        Time = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss")
                    }).ConfigureAwait(false);
            }

            await cache.RemoveAsync(GetChatOnlineKey(osClient, targetUserId)).ConfigureAwait(false);
            cache.HashDelete(GetOnlineHashKey(osClient), targetUserId);
            await NotifyOnlineChangedAsync(osClient, targetUserId).ConfigureAwait(false);

            return new DosResult(1, new
            {
                UserId = targetUserId,
                RevokedTokenCount = revokedTokenCount,
                ForcedTerminalCount = connectionIds.Count
            }, "用户所有终端登录信息已清除");
        }

        private static void NormalizeTerminalList(ClientInfo clientInfo, OsClientSecret clientModel)
        {
            if (clientInfo?.Terminals == null)
            {
                return;
            }

            clientInfo.Terminals = clientInfo.Terminals
                .Where(d => d != null
                            && !d.ConnectionId.DosIsNullOrWhiteSpace()
                            && !IsAnonymousTerminal(d)
                            && !IsTerminalExpired(d, clientModel))
                .OrderBy(d => IsTokenConnectionId(d.ConnectionId) ? 1 : 0)
                .ThenByDescending(d => d.LastActiveTime == default ? d.ConnectedTime : d.LastActiveTime)
                .GroupBy(GetTerminalIdentity, StringComparer.OrdinalIgnoreCase)
                .Select(d => d.First())
                .OrderByDescending(d => d.LastActiveTime == default ? d.ConnectedTime : d.LastActiveTime)
                .Take(20)
                .ToList();
        }

        private static void RemoveNullTerminals(ClientInfo clientInfo)
        {
            if (clientInfo == null)
            {
                return;
            }

            clientInfo.Terminals = (clientInfo.Terminals ?? new List<ClientTerminalInfo>())
                .Where(d => d != null)
                .ToList();
        }

        private static Task<DosResult> WithLoginSessionLockAsync(
            string osClient,
            string userId,
            Func<IMicroiCache, string, Task> action,
            bool bestEffort = false)
        {
            if (osClient.DosIsNullOrWhiteSpace() || userId.DosIsNullOrWhiteSpace())
                return Task.FromResult(new DosResult(0, null, "登录身份不完整"));
            var key = GetLoginTokenKey(osClient, userId);
            return MicroiEngine.Lock.ActionLockAsync(new MicroiLockParam
            {
                Key = key + ":Rotate", OsClient = osClient,
                // 心跳是次要更新。持锁的登录/退出仍按原等待策略完成，心跳在下个窗口补采。
                MaxRetryCount = bestEffort ? 1 : 0,
                Expiry = TimeSpan.FromSeconds(10), RetryIntervalMs = 10,
                UseExponentialBackoff = true
            }, () => action(MicroiEngine.CacheTenant.Cache(osClient), key));
        }

        private static void PersistPrunedLoginTokens(
            IMicroiCache cache,
            string osClient,
            string key,
            CurrentToken tokenModel,
            List<TokensModel> activeTokens)
        {
            var before = tokenModel?.Tokens?.Count ?? 0;
            if (before == activeTokens.Count) return;

            if (tokenModel.CurrentUser != null)
            {
                foreach (var expired in tokenModel.Tokens.Where(d => d != null && !d.RetiredTime.HasValue && !activeTokens.Contains(d)))
                {
                    var startedAt = expired.CreateTime == default ? tokenModel.CreateTime : expired.CreateTime;
                    var seconds = startedAt == default ? 0 : Math.Max(0, (long)(DateTime.Now - startedAt).TotalSeconds);
                    var context = new BaseParam
                    {
                        OsClient = osClient,
                        _CurrentUser = tokenModel.CurrentUser,
                        _ClientType = expired.ClientType,
                        _InvokeType = InvokeType.Client.ToString()
                    };
                    var duration = UserBehaviorAudit.FormatDuration(seconds);
                    UserBehaviorAudit.Track(context, "Session", "SessionExpired", "登录失效", "Session",
                        UserBehaviorAudit.HashIdentifier(expired.Token), $"登录状态因超时失效，本次登录共计{duration}",
                        new { Duration = duration, ClientType = expired.ClientType, Did = expired.Did }, true, seconds,
                        "TokenLifecycle", UserBehaviorAudit.HashIdentifier(expired.Token), expired.Did,
                        UserBehaviorAudit.DeterministicEventId($"session-expired|{osClient}|{UserBehaviorAudit.HashIdentifier(expired.Token)}"));
                }
            }

            if (activeTokens.Count == 0)
            {
                cache.Remove(key);
            }
            else
            {
                tokenModel.Tokens = activeTokens;
                tokenModel.Token = activeTokens[0].Token;
                tokenModel.UpdateTime = DateTime.Now;
                cache.Set(key, tokenModel);
            }
        }

        private static bool RemoveInactiveTerminals(ClientInfo clientInfo, List<TokensModel> activeTokens, OsClientSecret clientModel)
        {
            if (clientInfo?.Terminals?.Count is not > 0) return false;
            var activeHashes = activeTokens.Select(d => HashToken(d.Token)).ToHashSet(StringComparer.OrdinalIgnoreCase);
            return clientInfo.Terminals.RemoveAll(d =>
                d == null
                || IsAnonymousTerminal(d)
                || IsTerminalExpired(d, clientModel)
                || (!d.TokenHash.DosIsNullOrWhiteSpace() && !activeHashes.Contains(d.TokenHash))) > 0;
        }

        internal static string GetTerminalIdentity(ClientTerminalInfo terminal)
        {
            if (terminal == null)
            {
                return Guid.NewGuid().ToString("N");
            }

            if (!terminal.TokenHash.DosIsNullOrWhiteSpace())
            {
                return $"token:{terminal.TokenHash}";
            }
            var clientType = terminal.ClientType.DosIsNullOrWhiteSpace("PC");
            if (IsMeaningfulDid(terminal.Did)) return $"did:{clientType}:{terminal.Did}:{terminal.ConnectionId}";
            if (IsMeaningfulDeviceId(terminal.DeviceClientId)) return $"device:{clientType}:{terminal.DeviceClientId}:{terminal.ConnectionId}";
            return $"connection:{terminal.ConnectionId}";
        }

        private static bool IsMeaningfulDid(string did)
        {
            return !did.DosIsNullOrWhiteSpace()
                   && !string.Equals(did, "Empty", StringComparison.OrdinalIgnoreCase);
        }

        private static bool IsMeaningfulDeviceId(string deviceClientId)
        {
            return !deviceClientId.DosIsNullOrWhiteSpace()
                   && !string.Equals(deviceClientId, "Empty", StringComparison.OrdinalIgnoreCase);
        }

        private static bool IsAnonymousTerminal(ClientTerminalInfo terminal)
        {
            return terminal != null
                   && terminal.TokenHash.DosIsNullOrWhiteSpace()
                   && !IsMeaningfulDid(terminal.Did)
                   && !IsMeaningfulDeviceId(terminal.DeviceClientId);
        }

        private static bool IsTerminalExpired(ClientTerminalInfo terminal, OsClientSecret clientModel)
        {
            if (terminal == null)
            {
                return true;
            }

            var lastActive = terminal.LastActiveTime == default ? terminal.ConnectedTime : terminal.LastActiveTime;
            if (lastActive == default)
            {
                return false;
            }

            var clientType = terminal.ClientType.DosIsNullOrWhiteSpace("PC");
            var tokenLifetime = DiyToken.ResolveClientTokenLifetime(clientModel, clientType);
            return tokenLifetime > TimeSpan.Zero && DateTime.Now - lastActive > tokenLifetime;
        }

        private static bool IsTokenEntryStillActive(TokensModel tokenEntry, OsClientSecret clientModel)
        {
            if (tokenEntry == null)
            {
                return false;
            }
            if (!DiyToken.IsTokenEntryWithinRotationGrace(tokenEntry))
            {
                return false;
            }

            var clientType = tokenEntry.ClientType.DosIsNullOrWhiteSpace("Empty");
            var updateTime = tokenEntry.UpdateTime == default ? tokenEntry.CreateTime : tokenEntry.UpdateTime;
            if (updateTime == default)
            {
                return true;
            }

            var tokenLifetime = DiyToken.ResolveClientTokenLifetime(clientModel, clientType);
            return DateTime.Now - updateTime <= tokenLifetime;
        }

        private static void SaveClientInfo(IMicroiCache cache, string osClient, ClientInfo clientInfo)
        {
            if (cache == null || clientInfo?.UserId.DosIsNullOrWhiteSpace() != false)
            {
                return;
            }

            if ((clientInfo.ConnectionIds == null || clientInfo.ConnectionIds.Count == 0)
                && (clientInfo.Terminals == null || clientInfo.Terminals.Count == 0))
            {
                cache.Remove(GetChatOnlineKey(osClient, clientInfo.UserId));
                cache.HashDelete(GetOnlineHashKey(osClient), clientInfo.UserId);
                return;
            }

            cache.Set(GetChatOnlineKey(osClient, clientInfo.UserId), clientInfo);
            cache.HashSet(GetOnlineHashKey(osClient), clientInfo.UserId, clientInfo);
        }

        private static async Task SaveClientInfoAsync(IMicroiCache cache, string osClient, ClientInfo clientInfo)
        {
            if (cache == null || clientInfo?.UserId.DosIsNullOrWhiteSpace() != false)
            {
                return;
            }
            if ((clientInfo.ConnectionIds == null || clientInfo.ConnectionIds.Count == 0)
                && (clientInfo.Terminals == null || clientInfo.Terminals.Count == 0))
            {
                await cache.RemoveAsync(GetChatOnlineKey(osClient, clientInfo.UserId)).ConfigureAwait(false);
                cache.HashDelete(GetOnlineHashKey(osClient), clientInfo.UserId);
                return;
            }
            await cache.SetAsync(GetChatOnlineKey(osClient, clientInfo.UserId), clientInfo).ConfigureAwait(false);
            cache.HashSet(GetOnlineHashKey(osClient), clientInfo.UserId, clientInfo);
        }

        private static async Task<bool> RemoveLoginTokenAsync(string osClient, string userId, string tokenHash)
        {
            var removed = false;
            var lockResult = await WithLoginSessionLockAsync(osClient, userId, async (lockedCache, key) =>
            {
                var tokenModel = await lockedCache.GetAsync<CurrentToken>(key).ConfigureAwait(false);
                if (tokenModel?.Tokens == null || tokenModel.Tokens.Count == 0)
                {
                    return;
                }

                var before = tokenModel.Tokens.Count;
                var matchingToken = tokenModel.Tokens.FirstOrDefault(d =>
                    d != null && string.Equals(HashToken(d.Token), tokenHash, StringComparison.OrdinalIgnoreCase));
                if (matchingToken != null)
                    tokenModel.Tokens = DiyToken.WithoutLoginSession(tokenModel.Tokens, matchingToken.Token);

                if (tokenModel.Tokens.Count != before)
                {
                    removed = true;
                    tokenModel.UpdateTime = DateTime.Now;
                    if (tokenModel.Tokens.Count > 0)
                    {
                        tokenModel.Token = tokenModel.Tokens[0].Token;
                        await lockedCache.SetAsync(key, tokenModel).ConfigureAwait(false);
                    }
                    else
                    {
                        await lockedCache.RemoveAsync(key).ConfigureAwait(false);
                    }
                }
            }).ConfigureAwait(false);
            if (lockResult.Code != 1) throw new InvalidOperationException("终端会话锁不可用，未修改登录状态。");
            return removed;
        }

        private static async Task NotifyOnlineChangedAsync(string osClient, string changedUserId)
        {
            if (!RealtimePushRuntime.IsConfigured || osClient.DosIsNullOrWhiteSpace())
            {
                return;
            }

            var users = ListRawOnlineUsers(osClient);
            var adminConnections = users
                .Where(d => d.Level >= 9999)
                .SelectMany(d => d.ConnectionIds ?? new List<string>())
                .Distinct()
                .ToList();
            var changedConnections = users
                .Where(d => d.UserId == changedUserId)
                .SelectMany(d => d.ConnectionIds ?? new List<string>())
                .Distinct()
                .ToList();
            var targetConnections = adminConnections.Concat(changedConnections).Distinct().ToList();
            if (targetConnections.Count == 0)
            {
                return;
            }

            await RealtimePushRuntime.SendAsync(
                targetConnections,
                "ReceiveOnlineTerminalChanged",
                new
                {
                    OnlineUserCount = users.Count,
                    ChangedUserId = changedUserId,
                    UpdateTime = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss")
                }).ConfigureAwait(false);
        }

        private static async Task SendForceLogoutAsync(string connectionId, string reason)
        {
            if (!RealtimePushRuntime.IsConfigured || connectionId.DosIsNullOrWhiteSpace())
            {
                return;
            }
            await RealtimePushRuntime.SendAsync(
                new[] { connectionId },
                "ReceiveForceLogout",
                new
                {
                    Reason = reason,
                    Time = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss")
                }).ConfigureAwait(false);
        }

        private static List<ClientInfo> ListRawOnlineUsers(string osClient)
        {
            var cache = MicroiEngine.CacheTenant.Cache(osClient);
            return (cache.HashGetAllValues<ClientInfo>(GetOnlineHashKey(osClient)) ?? new List<ClientInfo>())
                .Where(d => d != null && !d.UserId.DosIsNullOrWhiteSpace() && (d.ConnectionIds?.Count > 0 || d.Terminals?.Count > 0))
                .ToList();
        }

        private static object ToUserView(ClientInfo clientInfo)
        {
            var terminals = clientInfo.Terminals ?? new List<ClientTerminalInfo>();
            var terminalCount = terminals.Count;
            var connectionCount = clientInfo.ConnectionIds?.Count ?? 0;
            var lastActiveTime = GetClientLastActiveTime(clientInfo);
            return new
            {
                clientInfo.UserId,
                clientInfo.UserName,
                clientInfo.Account,
                clientInfo.Level,
                clientInfo.UserAvatar,
                clientInfo.Ip,
                OnlineCount = terminalCount > 0 ? terminalCount : connectionCount,
                LastActiveTime = lastActiveTime == default ? clientInfo.ConnectedTime : lastActiveTime,
                Terminals = terminals
                    .Select(ToTerminalView)
                    .ToList()
            };
        }

        private static DateTime GetClientLastActiveTime(ClientInfo clientInfo)
        {
            if (clientInfo == null)
            {
                return default;
            }

            var terminalLastActive = (clientInfo.Terminals ?? new List<ClientTerminalInfo>())
                .Select(d => d == null ? default : (d.LastActiveTime == default ? d.ConnectedTime : d.LastActiveTime))
                .DefaultIfEmpty(default)
                .Max();
            return terminalLastActive == default ? clientInfo.ConnectedTime : terminalLastActive;
        }

        private static object ToTerminalView(ClientTerminalInfo item)
        {
            return new
            {
                item.ConnectionId,
                item.DeviceClientId,
                item.ClientType,
                item.Did,
                item.Ip,
                item.UserAgent,
                item.OtherInfo,
                item.ConnectedTime,
                item.LastActiveTime
            };
        }

        private static string GetOnlineHashKey(string osClient) => $"Microi:{osClient}:OnlineUsers";

        private static string GetChatOnlineKey(string osClient, string userId) => $"Microi:{osClient}:ChatOnline:{userId}";

        private static string GetLoginTokenKeyPrefix(string osClient) => LoginSessionCacheKeys.UserPrefix(osClient);

        private static string GetLoginTokenKey(string osClient, string userId) => LoginSessionCacheKeys.User(osClient, userId);

        private static string GetTokenConnectionId(string tokenHash) => $"{TokenConnectionPrefix}{tokenHash}";

        private static bool IsTokenConnectionId(string connectionId)
        {
            return !connectionId.DosIsNullOrWhiteSpace()
                   && connectionId.StartsWith(TokenConnectionPrefix, StringComparison.OrdinalIgnoreCase);
        }

        private static string HashToken(string token)
        {
            if (token.DosIsNullOrWhiteSpace())
            {
                return "";
            }
            return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token)));
        }
    }
}
