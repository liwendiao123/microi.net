/**
 * HTTP Header values must stay within printable ASCII for compatibility with
 * clients that convert them through Web IDL ByteString.
 */
export declare function resolveMcpDid(configuredDid?: string, hostname?: string): string;
export declare function resolveSessionDid(token: string, fallback: string): string;
//# sourceMappingURL=mcp-did.d.ts.map