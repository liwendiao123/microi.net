export declare const SOURCE_EDIT_DIRECTORY = ".microi-source-edit";
export declare const SOURCE_EDIT_CONCURRENT_MESSAGE = "\u53EF\u80FD\u6709\u4E24\u4F4D\u5F00\u53D1\u8005\u6B63\u5728\u4FEE\u6539\u540C\u4E00\u4E2A\u5FAE\u670D\u52A1\u3002\u5EFA\u8BAE\u5176\u4E2D\u4E00\u65B9\u6682\u505C\u3001\u4FDD\u7559\u672C\u5730\u6539\u52A8\uFF0C\u5F85\u53E6\u4E00\u65B9\u63D0\u4EA4\u540E\u91CD\u65B0\u62C9\u53D6\u5E76\u5408\u5E76\u3002";
export type SourceEditKind = 'frontend' | 'backend';
export interface SourceEditFile {
    relativePath: string;
    size: number;
    sha256: string;
}
export interface SourceEditSnapshot {
    appId: string;
    version: string | null;
    generation: number;
    sha256: string | null;
    object?: string;
}
export interface SourceEditTarget {
    apiBase: string;
    osClient: string;
    osClientType: string;
    osClientNetwork: string;
    kind: SourceEditKind;
}
export interface SourceEditOptions {
    directory: string;
    target: SourceEditTarget;
    readRemote: () => Promise<SourceEditSnapshot>;
    download: (remote: SourceEditSnapshot, directory: string, editId: string) => Promise<SourceEditFile[]>;
    scanLocal: (directory: string) => Promise<SourceEditFile[]>;
    track?: (appId: string, editId: string, action: 'Begin' | 'End') => Promise<boolean | null>;
}
export declare function checkedSourcePath(relativePath: string): string;
export declare function sourceEditManifestHash(files: readonly SourceEditFile[]): string;
export declare function hashSourceEditFile(file: string): Promise<string>;
export declare function mergeText(base: string, local: string, remote: string): Promise<Buffer | undefined>;
export declare function prepareSourceEdit(options: SourceEditOptions, resolution?: {
    preparationId: string;
    files: Record<string, string | null>;
}): Promise<{
    readyToEdit: boolean;
    directory: string;
    target: SourceEditTarget;
    editId: string;
    preparationId: `${string}-${string}-${string}-${string}-${string}`;
    verifiedAt: string;
    appId: string;
    version: string | null;
    generation: number;
    sourceSha256: string | null;
    verifiedFileCount: number;
    verifiedBytes: number;
    remoteChanged: boolean;
    parallelEdit: boolean | null;
    warning: string | undefined;
    conflicts: {
        path: string;
        baseSha256: string | null;
        localSha256: string | null;
        remoteSha256: string | null;
    }[];
    retainedLocalPaths: string[];
    autoMergedPaths: string[];
    incomingDirectory: string | undefined;
    baseDirectory: string | undefined;
}>;
export declare function requirePreparedSourceEdit(options: Pick<SourceEditOptions, 'directory' | 'target' | 'readRemote' | 'track'>, editId: string | undefined, observed?: SourceEditSnapshot, expectedPreviousSha256?: string): Promise<SourceEditSnapshot>;
export declare function finishSourceEdit(options: Pick<SourceEditOptions, 'directory' | 'target' | 'readRemote' | 'track'>, editId: string): Promise<{
    ended: boolean | null;
    directory: string;
    editId: string;
}>;
//# sourceMappingURL=microservice-edit.d.ts.map