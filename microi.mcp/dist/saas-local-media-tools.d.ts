import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { MicroiClient } from './microi-client.js';
export declare const localMediaProfileSchema: z.ZodObject<{
    Key: z.ZodString;
    Name: z.ZodString;
    Kind: z.ZodEnum<{
        image: "image";
        audio: "audio";
        video: "video";
    }>;
    Version: z.ZodString;
    Enabled: z.ZodBoolean;
    GraphFile: z.ZodString;
    GraphSha256: z.ZodString;
    Width: z.ZodNumber;
    Height: z.ZodNumber;
    Frames: z.ZodNumber;
    ReferenceCount: z.ZodNumber;
    AudioReferenceCount: z.ZodOptional<z.ZodNumber>;
    AudioDurationLimitMs: z.ZodOptional<z.ZodNumber>;
    DrivingVideoReferenceCount: z.ZodOptional<z.ZodNumber>;
    ReferenceAudioFromVideoCount: z.ZodOptional<z.ZodNumber>;
    SubjectMaskPoints: z.ZodOptional<z.ZodBoolean>;
    MinimumFreeVramMiB: z.ZodNumber;
    OutputNode: z.ZodString;
    OutputKey: z.ZodEnum<{
        audio: "audio";
        images: "images";
        videos: "videos";
        gifs: "gifs";
    }>;
    Bindings: z.ZodArray<z.ZodObject<{
        Node: z.ZodString;
        Input: z.ZodString;
        Value: z.ZodEnum<{
            Height: "Height";
            Language: "Language";
            Reference0: "Reference0";
            Reference1: "Reference1";
            Reference2: "Reference2";
            Reference3: "Reference3";
            Reference4: "Reference4";
            Reference5: "Reference5";
            Reference6: "Reference6";
            Reference7: "Reference7";
            Reference8: "Reference8";
            Prompt: "Prompt";
            NegativePrompt: "NegativePrompt";
            Width: "Width";
            Frames: "Frames";
            Seed: "Seed";
            VoiceId: "VoiceId";
            StylePreset: "StylePreset";
            AudioReference: "AudioReference";
            DrivingVideoReference: "DrivingVideoReference";
            ReferenceAudioFromVideo: "ReferenceAudioFromVideo";
            SubjectPositivePoints: "SubjectPositivePoints";
            SubjectNegativePoints: "SubjectNegativePoints";
        }>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export declare const localMediaProfilePatchSchema: z.ZodUnion<readonly [z.ZodObject<{
    Key: z.ZodString;
    Enabled: z.ZodBoolean;
}, z.core.$strict>, z.ZodObject<{
    Key: z.ZodString;
    Name: z.ZodString;
    Kind: z.ZodEnum<{
        image: "image";
        audio: "audio";
        video: "video";
    }>;
    Version: z.ZodString;
    Enabled: z.ZodBoolean;
    GraphFile: z.ZodString;
    GraphSha256: z.ZodString;
    Width: z.ZodNumber;
    Height: z.ZodNumber;
    Frames: z.ZodNumber;
    ReferenceCount: z.ZodNumber;
    AudioReferenceCount: z.ZodOptional<z.ZodNumber>;
    AudioDurationLimitMs: z.ZodOptional<z.ZodNumber>;
    DrivingVideoReferenceCount: z.ZodOptional<z.ZodNumber>;
    ReferenceAudioFromVideoCount: z.ZodOptional<z.ZodNumber>;
    SubjectMaskPoints: z.ZodOptional<z.ZodBoolean>;
    MinimumFreeVramMiB: z.ZodNumber;
    OutputNode: z.ZodString;
    OutputKey: z.ZodEnum<{
        audio: "audio";
        images: "images";
        videos: "videos";
        gifs: "gifs";
    }>;
    Bindings: z.ZodArray<z.ZodObject<{
        Node: z.ZodString;
        Input: z.ZodString;
        Value: z.ZodEnum<{
            Height: "Height";
            Language: "Language";
            Reference0: "Reference0";
            Reference1: "Reference1";
            Reference2: "Reference2";
            Reference3: "Reference3";
            Reference4: "Reference4";
            Reference5: "Reference5";
            Reference6: "Reference6";
            Reference7: "Reference7";
            Reference8: "Reference8";
            Prompt: "Prompt";
            NegativePrompt: "NegativePrompt";
            Width: "Width";
            Frames: "Frames";
            Seed: "Seed";
            VoiceId: "VoiceId";
            StylePreset: "StylePreset";
            AudioReference: "AudioReference";
            DrivingVideoReference: "DrivingVideoReference";
            ReferenceAudioFromVideo: "ReferenceAudioFromVideo";
            SubjectPositivePoints: "SubjectPositivePoints";
            SubjectNegativePoints: "SubjectNegativePoints";
        }>;
    }, z.core.$strict>>;
}, z.core.$strict>]>;
export declare const localMediaPoolSchema: z.ZodObject<{
    Protocol: z.ZodLiteral<"AiLocalMediaPool/2">;
    PolicyRevision: z.ZodOptional<z.ZodString>;
    ResourceFingerprint: z.ZodString;
    ImageConcurrency: z.ZodNumber;
    VideoConcurrency: z.ZodNumber;
    MaximumReservedVramMiB: z.ZodNumber;
    MaximumReservedRamBytes: z.ZodNumber;
    MinimumUnreservedVramMiB: z.ZodNumber;
    MinimumUnreservedRamBytes: z.ZodNumber;
    HostGrowthReserveBytes: z.ZodNumber;
    HostGrowthMeasurementSha256: z.ZodString;
    MaximumObservationAgeMs: z.ZodNumber;
    Workers: z.ZodArray<z.ZodObject<{
        Id: z.ZodEnum<{
            [x: string]: string;
        }>;
        Kind: z.ZodEnum<{
            image: "image";
            video: "video";
        }>;
        Enabled: z.ZodBoolean;
        InstanceId: z.ZodString;
        Endpoint: z.ZodString;
        RuntimeFingerprint: z.ZodString;
    }, z.core.$strict>>;
    Approvals: z.ZodArray<z.ZodObject<{
        ProfileKey: z.ZodString;
        ProfileVersion: z.ZodString;
        Kind: z.ZodEnum<{
            image: "image";
            video: "video";
        }>;
        GraphSha256: z.ZodString;
        RuntimeFingerprint: z.ZodString;
        MeasurementSha256: z.ZodString;
        ReservedVramMiB: z.ZodNumber;
        ReservedRamBytes: z.ZodNumber;
        MeasuredImageConcurrency: z.ZodNumber;
        MeasuredVideoConcurrency: z.ZodNumber;
    }, z.core.$strict>>;
}, z.core.$strict>;
export declare function registerSaasLocalMediaTools(server: McpServer, client: MicroiClient, tenant: string): void;
//# sourceMappingURL=saas-local-media-tools.d.ts.map