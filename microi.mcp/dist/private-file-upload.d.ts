export declare function privateUploadCheckpointPath(identity: string): string;
export declare function readPrivateUploadCheckpoint(file: string): Record<string, unknown> | undefined;
export declare function writePrivateUploadCheckpoint(file: string, value: Record<string, unknown>): void;
export declare const PRIVATE_UPLOAD_CHUNK_BYTES: number;
export declare const PRIVATE_UPLOAD_MAX_BYTES: number;
export interface PrivateUploadPlan {
    FileName: string;
    TotalSize: number;
    Sha256: string;
    PartSha256: string[];
}
export declare function planPrivateFileUpload(localFilePath: string, maximumBytes?: number): Promise<PrivateUploadPlan>;
export declare function validatePrivateUploadReceipt(value: unknown, plan: PrivateUploadPlan, target: string, complete?: boolean): asserts value is Record<string, unknown>;
export declare function validatePublicUploadReadback(value: Record<string, unknown>, plan: PrivateUploadPlan): void;
//# sourceMappingURL=private-file-upload.d.ts.map