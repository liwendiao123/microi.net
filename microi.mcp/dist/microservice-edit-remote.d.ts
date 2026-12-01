import type { ApiResponse, MicroiClient } from './microi-client.js';
import { type SourceEditFile, type SourceEditOptions, type SourceEditSnapshot, type SourceEditTarget } from './microservice-edit.js';
export declare function frontendSourceSnapshot(response: ApiResponse): {
    snapshot: SourceEditSnapshot;
    files: SourceEditFile[];
    appType: string;
    hasPublishedRuntime: boolean;
};
export declare function backendSourceSnapshot(response: ApiResponse, appId: string): SourceEditSnapshot;
export declare function readBackendSourceArchive(archive: string, destination?: string): Promise<SourceEditFile[]>;
export declare function verifyBackendReleaseSource(options: SourceEditOptions, input: {
    sourceArchivePath?: string;
    sourceSha256: string;
}): Promise<void>;
export declare function makeSourceEditOptions(client: MicroiClient, target: SourceEditTarget, appIdOrKey: string, directory: string, scanLocal: SourceEditOptions['scanLocal']): SourceEditOptions;
//# sourceMappingURL=microservice-edit-remote.d.ts.map