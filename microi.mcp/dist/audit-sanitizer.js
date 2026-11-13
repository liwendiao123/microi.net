const maximumInputLength = 16384, maximumJsonDepth = 32, maximumEncodedJsonDepth = 5;
const sensitive = 'password|pwd|token|authorization|cookie|api[-_]?key|api[-_]?v3[-_]?key|access[-_]?key(?:id|secret)?|secret|private[-_]?key(?:[-_]?pem)?|upload[-_]?proof|jwt|smscode|smscaptcha|captchavalue|logincode|encodingaeskey|connectionstring';
const sensitiveKey = new RegExp('(?:' + sensitive + ')', 'i');
const assignment = new RegExp('(?:' + sensitive + ')[\\\\"\'\\s]*[:=]', 'i');
const credential = /-----BEGIN[ A-Z0-9-]{0,80}PRIVATE KEY-----|\bBearer\s+[A-Za-z0-9._~+/=-]{8,}|(?:^|[^A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?![A-Za-z0-9_-])/i;
const signedPrivateAccess = /[?&](?:X-Amz-(?:Credential|Signature|Security-Token)|X-Oss-(?:Credential|Signature|Security-Token)|OSSAccessKeyId|Signature)=|\/api\/HDFS\/OpenPrivateFile\?(?:[^#\s]*&)?t=/i;
class Suppress extends Error {
    reason;
    constructor(reason) {
        super(reason);
        this.reason = reason;
    }
}
const hidden = (reason, length) => JSON.stringify({ LogContentSuppressed: true, Reason: reason, InputLength: length });
/** 仅处理审计副本；业务请求不修改。边界失败只保留长度统计，不发送半截秘密给旧后端。 */
export function sanitizeAuditContent(value, maximumOutputLength = 4000) {
    if (!value)
        return value;
    if (value.length > maximumInputLength)
        return hidden('InputTooLong', value.length);
    const sanitize = (text, encodedDepth) => {
        // 只精确保留既有三种无变量脱敏常量，防止TS→MCP→队列重入把安全哨兵当畸形JSON。
        // 不能按前缀/包含放行；哨兵后追加秘密仍走原失败关闭规则。
        if (text === '[敏感凭据内容已隐藏]' || text === '[含敏感赋值的日志片段已隐藏]' || text === '[敏感凭据或临时访问地址已隐藏]')
            return text;
        const trimmed = text.trimStart();
        if (/^[{[\"]/.test(trimmed)) {
            if (encodedDepth >= maximumEncodedJsonDepth)
                throw new Suppress('EncodedJsonTooDeep');
            let parsed;
            try {
                parsed = JSON.parse(text);
            }
            catch {
                throw new Suppress('InvalidOrDeepJson');
            }
            const project = (item, depth) => {
                if (depth > maximumJsonDepth)
                    throw new Suppress('InvalidOrDeepJson');
                if (Array.isArray(item))
                    return item.map(v => project(v, depth + 1));
                if (item && typeof item === 'object') {
                    const result = Object.create(null);
                    for (const [key, entry] of Object.entries(item))
                        result[key] = sensitiveKey.test(key) ? '***' : project(entry, depth + 1);
                    return result;
                }
                return typeof item === 'string' ? sanitize(item, encodedDepth + 1) : item;
            };
            return JSON.stringify(project(parsed, 1));
        }
        // 临时私有媒体URL只从日志副本隐藏；真实用户的业务FileUrl和普通HTTPS地址不变。
        if (credential.test(text) || signedPrivateAccess.test(text))
            return '[敏感凭据内容已隐藏]';
        return assignment.test(text) ? '[含敏感赋值的日志片段已隐藏]' : text;
    };
    try {
        const result = sanitize(value, 0);
        return result.length <= Math.max(256, maximumOutputLength) ? result : hidden('OutputTooLong', value.length);
    }
    catch (error) {
        return hidden(error instanceof Suppress ? error.reason : 'SanitizeFailed', value.length);
    }
}
/** 通用引擎不向审计发送参数值；只记录有界合法键名和数量，连未知字段的值也不读取。 */
export function summarizeAuditParameters(params) {
    try {
        const keys = params && typeof params === 'object' && !Array.isArray(params) ? Object.keys(params) : [];
        const safe = keys.filter(key => /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(key)).sort().slice(0, 64);
        return JSON.stringify({ ParameterValuesOmitted: true, FieldCount: keys.length, Fields: safe, OmittedFieldCount: keys.length - safe.length });
    }
    catch {
        return JSON.stringify({ ParameterValuesOmitted: true, ParameterSummaryUnavailable: true });
    }
}
//# sourceMappingURL=audit-sanitizer.js.map