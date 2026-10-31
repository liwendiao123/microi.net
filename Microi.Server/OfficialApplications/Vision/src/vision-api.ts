import { microiV8 } from './microi'

export type VisionMode = 'General' | 'Face'
export type VisionStatus =
  | 'Received'
  | 'LocalMatched'
  | 'AiPending'
  | 'AiMatched'
  | 'Unmatched'
  | 'LowQuality'
  | 'Failed'
  | 'ManualReview'
  | 'Corrected'

export type VisionResultSource = 'Database' | 'AI' | 'Manual' | 'None'
export type VisionFrozenState = 'Frozen' | 'NotFrozen' | 'Unknown'

export interface VisionSubject {
  Id: string
  ObjectNo: string
  Name: string
  CategoryId: string
  CategoryName: string
  ObjectType: string
  RecognitionMode: VisionMode
  ReviewRequired: number
  DefaultPriceMin: number | null
  DefaultPriceMax: number | null
  PriceUnit: string
  Currency: string
}

export interface VisionProfile {
  ProfileKey: string
  Name: string
  GeneralModelKey: string
  FaceModelKey: string
  GeneralThreshold: number
  FaceThreshold: number
  TopK: number
  CandidateLimit: number
  HnswEfSearch: number
  FrameIntervalMs: number
  TemporalWindowSize: number
  TemporalMinimumVotes: number
  TemporalMinimumConfidence: number
  AiFallbackEnabled: number
  FaceAiFallbackEnabled: number
  AiModelName: string
  RetainInputDays: number
  RetainFaceInput: number
}

export interface VisionBox {
  X: number
  Y: number
  Width: number
  Height: number
}

export interface VisionDetectedItem {
  DetectionIndex: number
  TrackId: string
  Label: string
  DetectionConfidence: number
  Box: VisionBox | null
  SubjectId: string
  SubjectName: string
  CategoryId: string
  CategoryName: string
  Similarity: number
  Threshold: number
  Matched: boolean
}

export interface VisionStability {
  Stable: boolean
  Key: string
  Name: string
  Votes?: number
  RequiredVotes?: number
  WindowSize?: number
  Confidence?: number
  VoteCount?: number
  WindowCount?: number
  AverageConfidence?: number
}

export interface VisionCapability {
  ModelKey: string
  ModelVersion: string
  Provider: string
  TaskType: string
  License: string
  Ready: boolean
  Message: string
}

export interface VisionCapabilities {
  MaximumEncodedImageBytes: number
  MaximumFrameBatchSize: number
  MaximumCandidateCount: number
  SupportedImageTypes: string[]
  Models: VisionCapability[]
}

export interface VisionDashboard {
  SubjectCount: number
  SampleCount: number
  PendingCount: number
  TodayCount: number
}

export interface VisionRecognition {
  Id: string
  RequestId: string
  FrameId: string
  StreamSessionId: string
  FrameSequence: number
  Mode: VisionMode
  Status: VisionStatus
  MatchSource: VisionResultSource
  DatabaseMatched: boolean
  AiPending: boolean
  Subject: null | {
    Id: string
    Name: string
    CategoryId: string
    CategoryName: string
  }
  LocalSimilarity: number
  Confidence: number
  Ai: null | {
    Label: string
    Category: string
    Description: string
    Candidates: Array<{ Label?: string; Confidence?: number }>
  }
  FrozenState: VisionFrozenState
  FreshnessPercent: number | null
  AttributeSource: VisionResultSource
  EstimatedPriceMin: number | null
  EstimatedPriceMax: number | null
  PriceUnit: string
  Currency: string
  PriceSource: VisionResultSource
  OriginalMatchSource: string
  CorrectionStatus: 'None' | 'Corrected' | 'Sampled'
  CorrectionNote: string
  CorrectedAt: string
  CorrectedBy: string
  SavedSampleId: string
  HasImage: boolean
  ImageUrl: string
  ModelKey: string
  ModelVersion: string
  QualityScore: number
  BackgroundTaskId: string
  RequestedAt: string
  CompletedAt: string
  ElapsedMs: number
  ErrorMessage: string
  DetectedItems: VisionDetectedItem[]
  Stability: VisionStability | null
}

export interface VisionBootstrap {
  Profile: VisionProfile
  Capabilities: VisionCapabilities
  Dashboard: VisionDashboard
  Recent: VisionRecognition[]
}

export interface VisionEnrollment {
  Id: string
  SampleNo: string
  SubjectId: string
  SubjectName: string
  CategoryName: string
  Mode: VisionMode
  ModelKey: string
  ModelVersion: string
  QualityScore: number
  Status: string
  FrozenState: VisionFrozenState
  FreshnessPercent: number | null
  EstimatedPriceMin: number | null
  EstimatedPriceMax: number | null
  PriceUnit: string
  Currency: string
  Warnings: string[]
}

interface EngineResponse<T> {
  Code: number
  Data?: T
  Msg?: string
}

export class VisionApiError extends Error {
  readonly code: number

  constructor(message: string, code = 0) {
    super(message)
    this.name = 'VisionApiError'
    this.code = code
  }
}

export async function runVision<T>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const response = await microiV8.ApiEngine.Run('platform-vision-runtime', {
    Action: action,
    ...payload,
  }) as EngineResponse<T> | null
  if (!response || response.Code !== 1 || response.Data === undefined) {
    throw new VisionApiError(response?.Msg || '视觉识别服务未返回有效结果。', response?.Code || 0)
  }
  return response.Data
}

export function createRequestId(prefix = 'vision'): string {
  const id = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID().replace(/-/g, '')
    : `${Date.now()}${Math.random().toString(16).slice(2)}`
  return `${prefix}-${id}`.slice(0, 80)
}

export async function fileToBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('图片读取失败。'))
    reader.onload = () => {
      const value = String(reader.result || '')
      const comma = value.indexOf(',')
      if (comma < 0) reject(new Error('图片编码格式无效。'))
      else resolve(value.slice(comma + 1))
    }
    reader.readAsDataURL(file)
  })
}

export function isTerminalVisionStatus(status: VisionStatus): boolean {
  return !['Received', 'AiPending'].includes(status)
}
