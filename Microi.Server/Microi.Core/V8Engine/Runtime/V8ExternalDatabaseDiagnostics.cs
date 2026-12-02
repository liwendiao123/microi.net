using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Runtime.CompilerServices;
using System.Text.RegularExpressions;
using System.Threading;
using Acornima;
using Acornima.Ast;
using Dos.ORM;
using Jint;
using Jint.Native;
using Jint.Native.Object;
using Jint.Runtime;
using Jint.Runtime.Interop;

namespace Microi.net
{
    internal static class V8ExternalDatabaseDiagnostics
    {
        internal const string ScriptSource = "<microi-v8>";
        private static readonly Regex StackFrame = new(
            @"\A\s*at (?:[^\r\n]*? \()?" + Regex.Escape(ScriptSource) + @":(?<line>[0-9]+):(?<column>[0-9]+)\)?(?:\r?\n|\z)",
            RegexOptions.CultureInvariant);
        private static readonly Regex UndefinedProperty = new(
            @"\ACannot read (?:property '(?<member>[^'\r\n]+)' of (?<value>undefined|null)|properties of (?<value>undefined|null) \(reading '(?<member>[^'\r\n]+)'\))\z",
            RegexOptions.CultureInvariant);
        private static readonly Regex SafeLabel = new(@"\A[\p{L}\p{M}\p{N}_.\- ]{1,128}\z", RegexOptions.CultureInvariant);
        private static readonly ConditionalWeakTable<JsValue, Failure> ConvertedFailures = new();

        internal sealed record Failure(
            string Code,
            string DbKey,
            string Reason,
            string Detail,
            string Script = null,
            int? Line = null,
            int? Column = null)
        {
            internal string Message =>
                $"扩展数据库【{DbKey}】{Detail}"
                + (Script == null ? "" : $"（脚本【{Script}】）")
                + (Line == null ? "" : Column == null ? $" [行:{Line}]" : $" [行:{Line}, 列:{Column}]");
        }

        // Jint 把 CLR 的同步异常转为可捕获的 Error，Task 拒绝则直接包装 CLR 异常。
        // 两条路径都用宿主侧的同一份脱敏证据，也不会在脚本里暴露原始异常。
        internal static void DecorateClrError(Engine engine, ObjectInstance error, Exception exception)
        {
            var failure = ResolveNativeFailure(exception, V8TenantContext.Current?.ExternalDatabases);
            if (failure == null) return;
            if (ReadCurrentFrame(engine) is { } frame)
                failure = failure with { Line = frame.Line, Column = frame.Column + 1 };
            ConvertedFailures.Add(error, failure);
            error.Set("message", failure.Message);
        }

        internal sealed class TaskRejectionConverter : IObjectConverter
        {
            public bool TryConvert(Engine engine, object value, out JsValue result)
            {
                result = JsValue.Undefined;
                if (value is not Exception exception)
                    return false;
                var failure = ResolveNativeFailure(exception, V8TenantContext.Current?.ExternalDatabases);
                if (failure == null)
                    return false;

                result = engine.Intrinsics.Error.Construct(failure.Message);
                ConvertedFailures.Add(result, failure);
                return true;
            }
        }

        internal static void ObserveMissingLookup(V8DatabaseCollection databases, string key)
        {
            var execution = V8TenantContext.Current;
            if (execution?.ScriptEngine == null || !ReferenceEquals(databases, execution.ExternalDatabases)
                || V8DatabaseCollection.IsReservedKey(key) || key.Length > 128)
                return;
            if (Interlocked.Increment(ref execution.ExternalDatabaseMisses) > 64
                || ReadCurrentFrame(execution.ScriptEngine) is not { } frame)
                return;

            // 键只用于当前脚本的实际访问位置；同一位置若访问多种键则标记为不确定。
            // 避免拿上一次可选检查的键解释另一个对象的 undefined，也限制故障脚本的内存占用。
            var lookups = execution.MissingDatabaseLookups ??= new();
            lookups.AddOrUpdate(frame, key, (_, previous) =>
                string.Equals(previous, key, StringComparison.OrdinalIgnoreCase) ? previous : string.Empty);
        }

        internal static Failure Resolve(Exception exception, V8DatabaseCollection databases, string scriptKey,
            Script script, int lineOffset)
        {
            try
            {
                return ResolveCore(exception, databases, scriptKey, script, lineOffset);
            }
            catch (Exception error) when (IsDiagnosticFailure(error))
            {
                // 例如被业务代码改写的 Error.stack 抛错时，保留实际业务异常。
                return null;
            }
        }

        private static Failure ResolveCore(Exception exception, V8DatabaseCollection databases, string scriptKey,
            Script script, int lineOffset)
        {
            var execution = V8TenantContext.Current;
            var error = exception switch
            {
                JavaScriptException js => js.Error,
                PromiseRejectedException rejection => rejection.RejectedValue,
                _ => null
            };
            var hasLocation = JintException.TryGetJavaScriptLocation(exception, out var location)
                && location.SourceFile == ScriptSource;

            Failure failure = null;
            if (error != null)
                ConvertedFailures.TryGetValue(error, out failure);
            failure ??= ResolveNativeFailure(exception, databases);
            if (failure != null && failure.Line == null && hasLocation)
            {
                failure = failure with
                {
                    Line = location.End.Line,
                    Column = location.Start.Line == location.End.Line ? location.Start.Column + 1 : null
                };
            }

            if (failure == null && script != null && databases != null && error is JsError scriptError)
            {
                failure = DiagnoseUnavailableAlias(databases, script, scriptError,
                    hasLocation ? location : null, execution?.MissingDatabaseLookups);
            }

            if (failure == null) return null;
            int? line = failure.Line > lineOffset ? failure.Line - lineOffset : null;
            return failure with
            {
                Script = string.IsNullOrWhiteSpace(scriptKey) ? null : GetSafeLabel(scriptKey, "当前 V8 脚本"),
                Line = line,
                Column = line.HasValue ? failure.Column : null
            };
        }

        private static Failure ResolveNativeFailure(Exception exception, V8DatabaseCollection databases)
        {
            try
            {
                return ResolveNativeFailureCore(exception, databases);
            }
            catch (Exception error) when (IsDiagnosticFailure(error))
            {
                return null;
            }
        }

        private static Failure ResolveNativeFailureCore(Exception exception, V8DatabaseCollection databases)
        {
            if (databases == null) return null;
            for (var cause = exception; cause != null; cause = cause.InnerException)
            {
                if (Database.TryGetConnectionOpenFailure(cause, out var database)
                    && databases.FindDatabaseKey(database) is { } dbKey)
                {
                    var evidence = DatabaseConnectionFailureEvidence.FromException(cause, DateTime.UtcNow, TimeSpan.Zero);
                    var reason = evidence.Reason switch
                    {
                        "AuthenticationRejected" => "连接被拒绝，请检查账号凭据和数据库授权。",
                        "DatabaseNotFound" => "找不到配置的数据库，请检查库名。",
                        "NameResolutionFailed" => "无法解析数据库主机，请检查地址和 DNS。",
                        "TlsHandshakeFailed" => "TLS 握手失败，请检查证书及加密设置。",
                        "TcpConnectionRefused" or "NetworkUnreachable" or "TcpConnectionReset"
                            or "SqlServerEndpointOpenFailed" => "无法连接，请检查数据库网络、端口和服务状态。",
                        "TcpConnectionTimeout" or "DriverConnectTimeout" => "连接超时，请检查网络和数据库服务状态。",
                        "DriverPoolWaitTimeout" => "连接池等待超时，请检查数据库负载和占用连接的请求。",
                        "ServerConnectionLimit" or "AccountConnectionLimit" or "ConnectionLimitOrHostBlock"
                            or "MySqlHostBlocked" => "数据库拒绝新连接，请检查连接数上限和来源主机状态。",
                        _ => "连接打开失败，请检查数据库服务和连接配置。"
                    };
                    return new Failure("V8_DB_CONNECTION_FAILED", GetSafeLabel(dbKey, "已配置"), evidence.ErrorCode, reason);
                }

                if (databases.TryGetInitializationFailure(cause, out var configurationKey))
                {
                    return new Failure("V8_DB_CONFIGURATION_INVALID", GetSafeLabel(configurationKey, "已配置"),
                        "InitializationFailed", "初始化失败，请在数据库管理中检查数据库类型和连接配置。");
                }
            }
            return null;
        }

        private static Failure DiagnoseUnavailableAlias(
            V8DatabaseCollection databases,
            Script script,
            JsError error,
            SourceLocation? location,
            ConcurrentDictionary<(int Line, int Column), string> lookups)
        {
            if (error.GetOwnProperty("message").Value is not JsString message)
                return null;
            var match = UndefinedProperty.Match(message.ToString());
            if (!match.Success)
                return null;

            // 优先用 Jint 的结构化位置；异步包装会丢失这一字段，但普通 Error 的来源栈仍可用。
            // 只匹配这个位置的成员表达式，单独出现英文异常文本不足以归因到扩展库。
            var frame = location == null ? ReadFirstFrame(error.Get("stack").ToString()) : null;
            if (location == null && frame == null)
                return null;
            var method = match.Groups["member"].Value;
            var path = FindMember(script, method, location, frame);
            if (path == null)
                return null;
            var member = (MemberExpression)path[^1];
            var receiver = member.Object;
            if (receiver is Identifier variable)
                receiver = FindConstantReceiver(path, variable.Name);
            if (receiver is not MemberExpression aliasAccess || !IsDatabaseAccess(aliasAccess))
                return null;

            var lookupLocation = aliasAccess.Location;
            if (lookups == null
                || !lookups.TryGetValue((lookupLocation.End.Line, lookupLocation.Start.Column), out var key))
            {
                key = GetPropertyName(aliasAccess);
                // Jint 的计算属性快速路径可能记录外层调用的结束行。多行直接访问
                // 仅在该位置也观测到同一个字面值时采用，不能以其它读取代替。
                var callLocation = member.Location;
                if (key == null
                    || !(databases.IsEmptySession(key)
                        || ReferenceEquals(receiver, member.Object) && lookups != null
                            && lookups.TryGetValue((callLocation.End.Line, callLocation.Start.Column), out var callKey)
                            && string.Equals(callKey, key, StringComparison.OrdinalIgnoreCase)))
                    return null;
            }
            if (string.IsNullOrWhiteSpace(key) || V8DatabaseCollection.IsReservedKey(key))
                return null;

            var property = member.Property.Location.Start;
            var label = GetSafeLabel(key, "未知别名");
            if (match.Groups["value"].Value == "undefined" && !databases.ContainsKey(key))
            {
                var (code, reason, detail) = databases.CatalogUnavailable
                    ? ("V8_DB_CATALOG_UNAVAILABLE", "CatalogUnavailable", "所属租户的扩展数据库目录读取失败，请检查主库和数据库管理配置。")
                    : databases.IsDisabled(key)
                        ? ("V8_DB_DISABLED", "Disabled", "已停用，请在当前租户的数据库管理中检查该库。")
                        : ("V8_DB_NOT_CONFIGURED", "Missing", "未配置，请在当前租户的数据库管理中检查该库。");
                return new Failure(code, label, reason, detail, Line: property.Line, Column: property.Column + 1);
            }
            if (databases.IsEmptySession(key))
            {
                return new Failure("V8_DB_CONFIGURATION_INVALID", label, "EmptySession",
                    "初始化后没有可用会话，请在数据库管理中检查连接配置。", Line: property.Line, Column: property.Column + 1);
            }
            return null;
        }

        private static List<Node> FindMember(
            Script script, string method, SourceLocation? exact, (int Line, int Column)? frame)
        {
            var startLine = exact?.Start.Line ?? frame.Value.Line;
            var endLine = exact?.End.Line ?? startLine;
            var path = new List<Node>();
            return Visit(script) ? path : null;

            bool Visit(Node node)
            {
                if (node.Location.Start.Line > endLine || node.Location.End.Line < startLine)
                    return false;
                path.Add(node);
                if (node is MemberExpression member && GetPropertyName(member) == method)
                {
                    var loc = member.Location;
                    var property = member.Property.Location;
                    if (exact.HasValue && (loc.Equals(exact.Value) || property.Equals(exact.Value)
                            || path.Count > 1 && path[^2] is CallExpression call
                                && ReferenceEquals(call.Callee, member) && call.Location.Equals(exact.Value))
                        || frame is { } position
                        && (loc.End.Line == position.Line && loc.Start.Column == position.Column
                            || property.End.Line == position.Line && property.Start.Column == position.Column))
                        return true;
                }
                foreach (var child in node.ChildNodes)
                {
                    if (Visit(child)) return true;
                }
                path.RemoveAt(path.Count - 1);
                return false;
            }
        }

        private static Acornima.Ast.Expression FindConstantReceiver(IReadOnlyList<Node> path, string name)
        {
            // 只解析当前作用域中错误发生前声明的 const，避免把同名形参、赋值或外层变量误判成扩展库。
            for (var index = path.Count - 2; index >= 0; index--)
            {
                var parent = path[index];
                var statements = parent switch
                {
                    BlockStatement block => block.Body,
                    Script script => script.Body,
                    _ => default
                };
                if (parent is not (BlockStatement or Script)) continue;
                var statement = path[index + 1];
                foreach (var previous in statements)
                {
                    if (ReferenceEquals(previous, statement)) break;
                    if (previous is not VariableDeclaration { Kind: VariableDeclarationKind.Const } declaration) continue;
                    foreach (var variable in declaration.Declarations)
                    {
                        if (variable.Id is Identifier identifier && identifier.Name == name)
                            return variable.Init;
                    }
                }
                return null;
            }
            return null;
        }

        private static bool IsDatabaseAccess(MemberExpression member) =>
            member.Object is MemberExpression { Object: Identifier { Name: "V8" } } collection
            && GetPropertyName(collection) == "Dbs";

        private static string GetPropertyName(MemberExpression member) => member.Property switch
        {
            Identifier identifier when !member.Computed => identifier.Name,
            StringLiteral literal when member.Computed => literal.Value,
            _ => null
        };

        private static (int Line, int Column)? ReadFirstFrame(string stack)
        {
            var match = StackFrame.Match(stack);
            return match.Success
                && int.TryParse(match.Groups["line"].ValueSpan, NumberStyles.None, CultureInfo.InvariantCulture, out var line)
                && int.TryParse(match.Groups["column"].ValueSpan, NumberStyles.None, CultureInfo.InvariantCulture, out var column)
                && line > 0 && column > 0
                ? (line, column - 1) : null;
        }

        private static (int Line, int Column)? ReadCurrentFrame(Engine engine)
        {
            try
            {
                return ReadFirstFrame(engine.Advanced.StackTrace);
            }
            catch (Exception error) when (IsDiagnosticFailure(error))
            {
                return null;
            }
        }

        private static bool IsDiagnosticFailure(Exception error) =>
            error is not (OutOfMemoryException or OperationCanceledException);

        private static string GetSafeLabel(string value, string fallback) =>
            value != null && SafeLabel.IsMatch(value) ? value : fallback;
    }
}
