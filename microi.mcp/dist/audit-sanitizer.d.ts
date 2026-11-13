/** 仅处理审计副本；业务请求不修改。边界失败只保留长度统计，不发送半截秘密给旧后端。 */
export declare function sanitizeAuditContent(value: string, maximumOutputLength?: number): string;
/** 通用引擎不向审计发送参数值；只记录有界合法键名和数量，连未知字段的值也不读取。 */
export declare function summarizeAuditParameters(params: unknown): string;
//# sourceMappingURL=audit-sanitizer.d.ts.map