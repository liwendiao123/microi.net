export declare function v8SourceSha256(source: string): string;
/** 三份源码只在本轮独占的临时目录内比较。冲突时不生成可误推送的源码。 */
export declare function mergeV8SourceText(base: string, local: string, remote: string): Promise<string | undefined>;
//# sourceMappingURL=v8-source-merge.d.ts.map