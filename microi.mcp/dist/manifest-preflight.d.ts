type RecordValue = Record<string, unknown>;
/**
 * 先校验原始声明，再交给兼容层归一化。兼容层会过滤无效成员，不能作为写前校验器；
 * 否则 AI 生成的一项错误可能被当成“未声明”，前面的合法资源却已写入。
 * 这里只返回路径和固定原因，不回显可能含代码、密钥或业务数据的原始值。
 */
export declare function validateManifestDeclarations(manifest: RecordValue): string[];
export {};
//# sourceMappingURL=manifest-preflight.d.ts.map