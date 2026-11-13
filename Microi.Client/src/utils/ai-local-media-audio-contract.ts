import type { AiNativeMediaReference } from './ai-timeline-contract';

/** Admission hook内的服务器冻结合同，不是允许浏览器提交任意Comfy图/路径的接口。 */
export interface LocalMediaSpeech {
  VoiceId: 'Vivian' | 'Serena' | 'Uncle_Fu' | 'Dylan' | 'Eric' | 'Ryan' | 'Aiden' | 'Ono_Anna' | 'Sohee';
  Language: 'Chinese' | 'English' | 'Japanese' | 'Korean' | 'German' | 'French' | 'Russian' | 'Portuguese' | 'Spanish' | 'Italian';
  /** Omit for the original natural request/hash. Nonempty preset requires the approved style graph and Vivian/Chinese. */
  StylePreset?: '' | 'SciFiRestrained';
}
/** 明确引用本人原生video/mp4的一段音轨；保原视频SHA，必须附本人CPU Inspect收据。 */
export interface LocalMediaVideoAudioReference extends AiNativeMediaReference {
  InspectionTaskId: string;
  AudioStreamIndex: 0;
  InMs: number;
  OutMs: number;
}
export interface LocalMediaAudioAssetInputs {
  ReferenceAudioFromVideo?: LocalMediaVideoAudioReference;
  AudioReference?: AiNativeMediaReference;
  DrivingVideoReference?: AiNativeMediaReference;
}
export interface LocalMediaSpeechRequest {
  WorkflowKey: string;
  Prompt: string;
  Speech: LocalMediaSpeech;
  Width: 0;
  Height: 0;
  Frames: 0;
  Seed: number;
}
export interface LocalMediaAudioOutput {
  Private: true;
  Permanent: true;
  Storage: 'Microi.HDFS';
  FilePath: string;
  FileSize: number;
  ContentType: 'audio/flac';
  Sha256: string;
  Probe: { MediaKind: 'audio'; AudioCodec: 'flac'; DurationMs: number; AudioSampleRate: number; AudioSamples: number; ProbeKind: 'FLAC_STREAMINFO' };
}

/** Only the fixed, approved fifteen-second local instrumental preset. */
export interface LocalMediaMusicRequest {
  WorkflowKey: 'ace15-t2music-turbo-15s';
  Prompt: string;
  Music: { DurationSeconds: 15; Instrumental: true };
  Width: 0; Height: 0; Frames: 0; Seed: number;
}
