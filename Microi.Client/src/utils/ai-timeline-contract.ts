/** 9.0.3候选合同；Ready及任务终态必须由目标服务器独立回读，声明不代表部署。 */
export interface AiNativeMediaReference {
  NativeTaskId: string;
  OutputIndex: number;
  /** InspectTimelineSource成功后获得的真实私有对象SHA-256；导出时必填。 */
  ExpectedSha256: string;
}
export interface AiTimelineClip extends AiNativeMediaReference {
  InMs: number;
  OutMs: number;
}
export interface AiTimelineAudioTrack extends AiNativeMediaReference {
  ClipIndex: number;
  InMs: number;
  OutMs: number;
  GainDb?: number;
  Mode: 'mix' | 'replace';
}
export interface AiTimelineInspectRequest {
  RequestId: string;
  Source: Omit<AiNativeMediaReference, 'ExpectedSha256'> & { ExpectedSha256?: string };
}
export interface AiTimelineExportRequest {
  RequestId: string;
  Preset: 'landscape720' | 'portrait720' | 'square720';
  Clips: AiTimelineClip[];
  /** 每镜至多一条本人原生音频；为空时保留源音轨，缺失/无效音频拒绝导出。 */
  AudioReferences?: AiTimelineAudioTrack[];
  AssetAudioTracks?: AiTimelineAssetAudioTrack[];
}
export interface AiPrivateAudioFieldReference {
  FormEngineKey: string;
  FormDataId: string;
  FieldId: string;
  SysMenuId: string;
  AttachmentId: string;
  /** 首检保留普通私有上传响应的_UploadProof；保存字段会移除，不存入业务表或任务。 */
  UploadProof?: string;
}
export interface AiPrivateAudioInspectRequest {
  RequestId: string;
  Source: AiPrivateAudioFieldReference;
  ExpectedSha256: string;
}
export interface AiTimelineAssetAudioTrack {
  /** 本人Succeeded的UploadedPrivateAudioInspection收据；不是模型NativeTaskId。 */
  AssetReceiptTaskId: string;
  ExpectedSha256: string;
  /** 整条时间线位置；不循环，最多16条。 */
  StartMs: number;
  InMs: number;
  OutMs: number;
  /** -36..6 dB，默认-18。 */
  GainDb?: number;
}
export interface AiTimelineExportCapabilities {
  Ready: boolean;
  CpuConcurrency: 1;
  UsesGpu: false;
  MaxClips: 1200;
  MaxClipMs: 5000;
  MaxDurationMs: 6000000;
  FrameRate: 24;
  SupportsAudio: true;
  SupportsPrivateAudioAssets: true;
  MaxAssetAudioTracks: 16;
  MaxAudioAssetBytes: 268435456;
  UploadedAudioReference: 'AssetReceiptTaskId+ExpectedSha256';
  SupportsSubtitles: false;
  MinimumServerVersion: '9.0.3';
  MaxOutputBytes: number;
  StorageObjectHardLimitBytes: 34359738368;
}
