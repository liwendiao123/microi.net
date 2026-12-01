import crypto from 'node:crypto';
const MAX_DID_LENGTH = 128;
const PRINTABLE_ASCII_PATTERN = /^[\x20-\x7E]+$/;
/**
 * HTTP Header values must stay within printable ASCII for compatibility with
 * clients that convert them through Web IDL ByteString.
 */
export function resolveMcpDid(configuredDid, hostname = 'Unknown') {
    const fallback = `MCP:${hostname || 'Unknown'}`;
    const raw = String(configuredDid || fallback).trim() || 'MCP:Unknown';
    if (raw.length <= MAX_DID_LENGTH && PRINTABLE_ASCII_PATTERN.test(raw)) {
        return raw;
    }
    const digest = crypto
        .createHash('sha256')
        .update(raw, 'utf8')
        .digest('hex')
        .slice(0, 16);
    const stem = raw
        .normalize('NFKD')
        .replace(/[^\x20-\x7E]/g, '')
        .replace(/[^A-Za-z0-9._:-]+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^[-.:]+|[-.:]+$/g, '') || 'MCP';
    const maxStemLength = MAX_DID_LENGTH - digest.length - 1;
    return `${stem.slice(0, maxStemLength)}-${digest}`;
}
export function resolveSessionDid(token, fallback) {
    try {
        const payload = JSON.parse(Buffer.from(token.split('.')[1] || '', 'base64url').toString('utf8'));
        const did = payload?.Did;
        if (typeof did === 'string' && did === did.trim() && did.length <= MAX_DID_LENGTH
            && !/^empty$/i.test(did) && PRINTABLE_ASCII_PATTERN.test(did))
            return did;
    }
    catch { /* 旧版或不透明会话继续沿用配置的终端标识。 */ }
    return fallback;
}
//# sourceMappingURL=mcp-did.js.map