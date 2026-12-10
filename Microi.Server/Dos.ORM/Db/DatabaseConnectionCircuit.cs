using System;
using System.Globalization;
using System.Net.Sockets;
using System.Security.Authentication;
using System.Threading;
using SocketFailure = System.Net.Sockets.SocketError;

namespace Dos.ORM
{
    /// <summary>连接打开阶段的脱敏证据。异常正文、连接串和数据库口令不进入此对象。</summary>
    public sealed class DatabaseConnectionFailureEvidence
    {
        public string DiagnosticId { get; internal set; }
        public DateTime ObservedAtUtc { get; internal set; }
        public string ErrorCode { get; internal set; }
        public string Reason { get; internal set; }
        public int? DriverNumber { get; internal set; }
        public string SocketError { get; internal set; }
        public long OpenDurationMilliseconds { get; internal set; }
        public string ExceptionType { get; internal set; }
        public string RootExceptionType { get; internal set; }
        public string Provider { get; internal set; }

        // SqlClient 的 Number 只代表 Errors[0]。SNI 建连时可能先给 0，再给具体错误。
        internal static string DescribeSqlServerOpen(global::System.Data.SqlClient.SqlException error, out int number)
        {
            number = error.Number;
            foreach (global::System.Data.SqlClient.SqlError item in error.Errors)
            {
                var reason = SqlServerOpenReason(item.Number, item.Message);
                if (reason != "SqlServerOpenFailed" && item.Number != 0)
                {
                    number = item.Number;
                    return reason;
                }
                if (number == 0 && item.Number != 0) number = item.Number;
            }
            return SqlServerOpenReason(number, error.Message);
        }

        internal static string SqlServerOpenReason(int number, string message)
        {
            bool Has(string marker) => message?.IndexOf(marker, StringComparison.OrdinalIgnoreCase) >= 0;
            switch (number)
            {
                case 18452:
                case 18456:
                    return "AuthenticationRejected";
                case 4060:
                case 911:
                    return "DatabaseNotFound";
                case -2:
                case 258:
                case 10060:
                    return "DriverConnectTimeout";
                case 11001:
                case 11004:
                    return "NameResolutionFailed";
                case 10061:
                    return "TcpConnectionRefused";
                case 64:
                case 10053:
                case 10054:
                    return "TcpConnectionReset";
                case 26:
                case 40:
                case 53:
                case 10051:
                case 10065:
                    return "SqlServerEndpointOpenFailed";
            }
            if (Has("timeout expired") || Has("连接超时") || Has("超时时间已到")) return "DriverConnectTimeout";
            if (Has("network-related or instance-specific") || Has("与网络相关的或特定于实例的")
                || Has("error: 40 -") || Has("error: 26 -")) return "SqlServerEndpointOpenFailed";
            return "SqlServerOpenFailed";
        }

        internal static DatabaseConnectionFailureEvidence FromException(Exception error, DateTime now, TimeSpan elapsed)
        {
            var code = Database.ClassifyConnectionFailure(error);
            int? number = null;
            SocketException socket = null;
            var tls = false;
            var timedOut = false;
            string sqlReason = null;
            for (var cause = error; cause != null; cause = cause.InnerException)
            {
                if (cause is global::MySql.Data.MySqlClient.MySqlException mysql && mysql.Number != 0)
                    number ??= mysql.Number;
                if (cause is global::MySqlConnector.MySqlException connector && connector.Number != 0)
                    number ??= connector.Number;
                if (cause is global::System.Data.SqlClient.SqlException sql)
                {
                    sqlReason = DescribeSqlServerOpen(sql, out var sqlNumber);
                    number ??= sqlNumber;
                }
                if (cause is SocketException socketCause) socket = socketCause;
                if (cause is AuthenticationException) tls = true;
                if (cause is TimeoutException || cause is OperationCanceledException) timedOut = true;
            }

            var socketError = socket?.SocketErrorCode;
            var reason = code switch
            {
                "DatabaseCapacityExceeded" when number == 1129 => "MySqlHostBlocked",
                "DatabaseCapacityExceeded" when number == 1203 => "AccountConnectionLimit",
                "DatabaseCapacityExceeded" when number == 1040 => "ServerConnectionLimit",
                "DatabaseCapacityExceeded" => "ConnectionLimitOrHostBlock",
                "DatabasePoolExhausted" => "DriverPoolWaitTimeout",
                _ when number == 1045 || number == 18456 => "AuthenticationRejected",
                _ when number == 1049 || number == 4060 => "DatabaseNotFound",
                _ when tls => "TlsHandshakeFailed",
                _ when socketError == SocketFailure.HostNotFound || socketError == SocketFailure.NoData
                    || socketError == SocketFailure.TryAgain || socketError == SocketFailure.NoRecovery => "NameResolutionFailed",
                _ when socketError == SocketFailure.ConnectionRefused => "TcpConnectionRefused",
                _ when socketError == SocketFailure.NetworkUnreachable || socketError == SocketFailure.HostUnreachable => "NetworkUnreachable",
                _ when socketError == SocketFailure.ConnectionReset || socketError == SocketFailure.ConnectionAborted => "TcpConnectionReset",
                _ when socketError == SocketFailure.TimedOut => "TcpConnectionTimeout",
                "DatabaseCredentialsRejected" => "AuthenticationRejected",
                "DatabaseNotFound" => "DatabaseNotFound",
                "DatabaseHostInvalid" => "NameResolutionFailed",
                _ when number == -2 || timedOut => "DriverConnectTimeout",
                _ when sqlReason != null => sqlReason,
                _ when number == 1043 => "MySqlHandshakeFailed",
                "DatabaseEndpointUnreachable" => "DriverConnectFailed",
                _ => "OpenFailed"
            };
            switch (reason)
            {
                case "NameResolutionFailed":
                    code = "DatabaseHostInvalid";
                    break;
                case "AuthenticationRejected":
                    code = "DatabaseCredentialsRejected";
                    break;
                case "DatabaseNotFound":
                    code = "DatabaseNotFound";
                    break;
                case "TlsHandshakeFailed":
                case "TcpConnectionRefused":
                case "NetworkUnreachable":
                case "TcpConnectionReset":
                case "TcpConnectionTimeout":
                case "DriverConnectTimeout":
                case "MySqlHandshakeFailed":
                case "SqlServerEndpointOpenFailed":
                    code = "DatabaseEndpointUnreachable";
                    break;
            }

            return new DatabaseConnectionFailureEvidence
            {
                ObservedAtUtc = now, ErrorCode = code, Reason = reason, DriverNumber = number,
                Provider = sqlReason == null ? null : "SqlServer",
                ExceptionType = error?.GetType().Name, RootExceptionType = error?.GetBaseException().GetType().Name,
                SocketError = socketError?.ToString(), OpenDurationMilliseconds = Math.Max(0, (long)elapsed.TotalMilliseconds)
            };
        }

        internal bool IsTransient => ErrorCode == "DatabaseCapacityExceeded" || ErrorCode == "DatabasePoolExhausted"
            || ErrorCode == "DatabaseEndpointUnreachable" || ErrorCode == "DatabaseHostInvalid";

        internal string ToLogMessage() =>
            $"DiagnosticId={DiagnosticId}; AtUtc={ObservedAtUtc:O}; ErrorCode={ErrorCode}; Reason={Reason}; DriverNumber={DriverNumber?.ToString(CultureInfo.InvariantCulture) ?? "Unknown"}; SocketError={SocketError ?? "Unknown"}; OpenMs={OpenDurationMilliseconds.ToString(CultureInfo.InvariantCulture)}; Provider={Provider ?? "Unknown"}; ExceptionType={ExceptionType}; RootExceptionType={RootExceptionType}";
    }

    /// <summary>每个实际驱动池独立退避。首发失败保留，冷却后只开放一个恢复尝试。</summary>
    internal sealed class DatabaseConnectionCircuit
    {
        internal readonly struct Attempt
        {
            internal Attempt(long revision, bool isProbe) { Revision = revision; IsProbe = isProbe; }
            internal readonly long Revision;
            internal readonly bool IsProbe;
        }

        private readonly object gate = new object();
        private long revision;
        // 非负值标识已发布的健康代次。只有进入退避的连接池才需要在借用时持锁。
        private long availableRevision;
        private int consecutiveFailures;
        private bool probing;
        private DateTime nextAttemptUtc;
        private DateTime? recoveredAtUtc;
        private DatabaseConnectionFailureEvidence firstFailure;
        private DatabaseConnectionFailureEvidence lastFailure;
        private DatabaseConnectionFailureEvidence lastPressureFailure;

        internal void CheckAvailable(DateTime now)
        {
            if (Volatile.Read(ref availableRevision) >= 0) return;
            lock (gate) ThrowIfBlocked(now);
        }

        internal Attempt Begin(DateTime now)
        {
            var healthy = Volatile.Read(ref availableRevision);
            if (healthy >= 0) return new Attempt(healthy, false);
            lock (gate)
            {
                ThrowIfBlocked(now);
                probing = consecutiveFailures > 0;
                return new Attempt(revision, probing);
            }
        }

        private void ThrowIfBlocked(DateTime now)
        {
            var remaining = probing ? TimeSpan.FromSeconds(1) : nextAttemptUtc - now;
            if (remaining > TimeSpan.Zero)
                Database.ThrowIfConnectionBackoffActive(remaining, lastFailure?.ErrorCode, firstFailure?.DiagnosticId);
        }

        internal bool Fail(Attempt attempt, DatabaseConnectionFailureEvidence failure, int maximumBackoffSeconds, out bool publish)
        {
            lock (gate)
            {
                publish = false;
                // 旧的在途连接失败不能延长已开启的退避，也不能覆盖首发原因。
                if (attempt.Revision != revision) return false;
                var credentialsRejected = failure.ErrorCode == "DatabaseCredentialsRejected";
                if (!attempt.IsProbe && !failure.IsTransient && !credentialsRejected
                    && lastFailure?.Reason == failure.Reason && lastFailure?.ErrorCode == failure.ErrorCode
                    && failure.ObservedAtUtc - lastFailure.ObservedAtUtc < TimeSpan.FromSeconds(30))
                    return false;

                var startsIncident = consecutiveFailures == 0;
                failure.DiagnosticId = startsIncident ? Guid.NewGuid().ToString("N") : firstFailure.DiagnosticId;
                if (startsIncident)
                {
                    firstFailure = failure;
                    recoveredAtUtc = null;
                }
                publish = startsIncident || lastFailure?.Reason != failure.Reason
                    || lastFailure?.DriverNumber != failure.DriverNumber || lastFailure?.SocketError != failure.SocketError;
                lastFailure = failure;
                if (failure.IsTransient) lastPressureFailure = failure;
                probing = false;
                // 已断开的池只能由成功的探测恢复。驱动偶尔在探测时只给出无编号错误；
                // 若据此解除退避，所有排队请求都会重新冲击尚未恢复的数据库。
                var unknownProbeFailure = attempt.IsProbe && failure.ErrorCode == "DatabaseConnectionUnavailable";
                // 认证拒绝按精确驱动池冷却，改密产生的新池可立即使用；不计入连接压力。
                if ((failure.IsTransient || unknownProbeFailure || credentialsRejected || failure.Reason == "SqlServerOpenFailed") && maximumBackoffSeconds > 0)
                {
                    // 从这一刻起并发调用走旧的锁内检查。较早已取得代次的请求不能延长新退避。
                    Volatile.Write(ref availableRevision, -1);
                    consecutiveFailures = Math.Min(8, consecutiveFailures + 1);
                    var ceiling = Math.Min(120, maximumBackoffSeconds);
                    var baseDelay = credentialsRejected ? 30 << (Math.Min(consecutiveFailures, 3) - 1) : 1 << consecutiveFailures;
                    // 按事故编号错开节点恢复时刻，网络与凭据错误分别从 2 秒与 30 秒起步。
                    var jitter = (Convert.ToInt32(failure.DiagnosticId.Substring(0, 2), 16) / 255.0) * 0.2;
                    nextAttemptUtc = failure.ObservedAtUtc.AddSeconds(Math.Min(ceiling, baseDelay * (1 + jitter)));
                    revision++;
                }
                else
                {
                    consecutiveFailures = 0;
                    nextAttemptUtc = default;
                    Volatile.Write(ref availableRevision, revision);
                }
                return true;
            }
        }

        internal void Complete(Attempt attempt, DateTime now)
        {
            if (!attempt.IsProbe) return;
            lock (gate)
            {
                if (attempt.Revision != revision) return;
                probing = false;
                consecutiveFailures = 0;
                nextAttemptUtc = default;
                recoveredAtUtc = now;
                revision++;
                Volatile.Write(ref availableRevision, revision);
            }
        }

        internal void Cancel(Attempt attempt)
        {
            if (!attempt.IsProbe) return;
            lock (gate)
            {
                if (attempt.Revision == revision) probing = false;
            }
        }

        internal void Reset()
        {
            lock (gate)
            {
                probing = false;
                consecutiveFailures = 0;
                nextAttemptUtc = default;
                revision++;
                Volatile.Write(ref availableRevision, revision);
            }
        }

        internal void Capture(ConnectionPoolSnapshot snapshot, DateTime now)
        {
            lock (gate)
            {
                snapshot.BackoffSeconds = Math.Ceiling(Math.Max(0, (nextAttemptUtc - now).TotalSeconds));
                snapshot.FailureCode = consecutiveFailures > 0 ? lastFailure?.ErrorCode : null;
                snapshot.CircuitState = probing ? "Probing" : snapshot.BackoffSeconds > 0 ? "Open" :
                    consecutiveFailures > 0 ? "ProbeAvailable" : "Closed";
                snapshot.FirstConnectionFailure = firstFailure;
                snapshot.LastConnectionFailure = lastFailure;
                snapshot.LastConnectionRecoveryUtc = recoveredAtUtc;
                snapshot.LastPressureFailureUtc = lastPressureFailure?.ObservedAtUtc;
                snapshot.LastPressureFailureCode = lastPressureFailure?.ErrorCode;
                snapshot.LastPressureFailureNumber = lastPressureFailure?.DriverNumber;
            }
        }
    }
}
