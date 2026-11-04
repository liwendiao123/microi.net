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
export declare const PRIVATE_FILE_OPERATIONS: readonly ["Complete", "Verify", "PublishPublic", "ProbePublic"];
export type PrivateFileOperation = typeof PRIVATE_FILE_OPERATIONS[number];
export interface PrivateFileOperationScope {
    ApiBase: string;
    OsClient: string;
    OwnerId: string;
    Operation: PrivateFileOperation;
    Target: string;
    SessionId: string;
    StorageBindingHash: string;
    PublishPublic?: true;
}
export interface PrivateFileOperationJournal extends PrivateFileOperationScope {
    OperationProtocol: 'PrivateFileOperation/1';
    RequestId: string;
    TaskId?: string;
    State: 'Pending' | 'Terminal';
    TaskStatus?: string;
}
export interface PrivateFileOperationResponse {
    Code: number;
    Data: unknown;
    Msg: string;
    DataAppend?: Record<string, unknown>;
}
export declare function privateFileOperationCheckpoint(scope: Omit<PrivateFileOperationScope, 'OwnerId'>): string;
export declare function beginPrivateFileOperation(file: string, scope: PrivateFileOperationScope): PrivateFileOperationJournal;
export declare function savePrivateFileOperation(file: string, journal: PrivateFileOperationJournal): void;
export declare function validatePrivateFileOperationResponse(response: PrivateFileOperationResponse, journal: PrivateFileOperationJournal): Record<string, unknown> | undefined;
export declare function pollPrivateFileOperation(options: {
    journal: PrivateFileOperationJournal;
    send: (request: Record<string, unknown>, timeoutMs: number) => Promise<PrivateFileOperationResponse>;
    persist: (value: PrivateFileOperationJournal) => void;
    validate: (value: unknown) => void;
    timeoutMs?: number;
    now?: () => number;
    wait?: (ms: number) => Promise<void>;
}): Promise<PrivateFileOperationResponse>;
//# sourceMappingURL=private-file-upload.d.ts.map