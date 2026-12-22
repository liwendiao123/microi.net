import { withApplicationGateDiagnostic } from './application-gate-diagnostic.js';
import { sanitizeAuditContent } from './audit-sanitizer.js';
import { validateFieldQuality } from './form-generation-quality.js';
import { fieldDescriptionModeValue, tableAlignValue, normalizeFormNavigationVisibility, mergeFormNavigationVisibility } from './form-presentation.js';
import { normalizeTableV8Event } from './table-v8-events.js';
import crypto from 'node:crypto';
import { planPrivateFileUpload, validatePrivateUploadReceipt, validatePublicUploadReadback, PRIVATE_UPLOAD_CHUNK_BYTES,
  privateUploadCheckpointPath, readPrivateUploadCheckpoint, writePrivateUploadCheckpoint,
  PRIVATE_FILE_OPERATIONS, privateFileOperationCheckpoint, beginPrivateFileOperation,
  savePrivateFileOperation, pollPrivateFileOperation,
  type PrivateFileOperation, type PrivateFileOperationScope } from './private-file-upload.js';
import fs from 'node:fs';
import { resolveMenuIconClass } from './menu-icons.js';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { API } from './api-paths.js';
import { reportOperation, reportDdlEvents } from './operation-progress.js';
import { createReadIdentityGuard } from './context-reading.js';
import { resolveMcpDid, resolveSessionDid } from './mcp-did.js';
import {
  normalizeAuthorizationToken,
  selectPreferredAuthorizationTokenFromCandidates,
  shouldRefreshAuthorizationToken,
} from './token-utils.js';
import { assertPayloadSourceIntegrity, assertSourceIntegrity } from './source-integrity.js';
import { prepareV8VersionedCode } from './v8-version.js';
import { mergeV8SourceText, v8SourceSha256 } from './v8-source-merge.js';
import { readWorkspaceCredentials, unprotectSessionToken, protectSessionToken, isProtectedSessionToken } from './workspace-protected-credentials.js';

/** Microi 后端登录身份失效错误码（与 diy_lang 表中 NoLogin 一致） */
const AUTH_FAILURE_CODES = new Set([1001, 1002]);
const DEFAULT_LOGIN_RSA_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC7q21EG3HiSFNO9XFUJoMeyz2R
XaFX8UgCFE4d4pvK6IvQsWunm+WfYqgrSzBMS1LH1fstmZB0wnVUX1uGROaZTKGZ
1rS/MVn4i6CsPgP9Q7nFV6dZvbxro1byH/E3CV/Q1CgCDeue9FzQUlWQ+UZld8Jg
1DsI9VJ7gTHGL3R7sQIDAQAB
-----END PUBLIC KEY-----`;

export interface MicroiConfig {
  apiBaseUrl: string;
  username: string;
  password: string;
  osClient?: string;
  /** SaaS tenant type used to disambiguate profiles sharing the same API and OsClient. */
  osClientType?: string;
  /** SaaS tenant network used to disambiguate profiles sharing the same API, OsClient and type. */
  osClientNetwork?: string;
  rsaPublicKey?: string;
  /** 直接传入已有 Token（跳过帐号密码登录，适用于需要验证码的服务器） */
  token?: string;
  /** Token 文件路径（VS Code 扩展写入；MCP 自身刷新时也会回写以保持同步） */
  tokenFilePath?: string;
  /** stdio 项目连接跟随该连接精确槽位内的新导入会话。 */
  followSharedSession?: boolean;
  /** MCP 仅写入无密恢复请求；VS Code 扩展使用 SecretStorage 中的凭据完成重登。 */
  authRecoveryRequestDir?: string;
  /** Windows DPAPI(CurrentUser) 工作区凭据保险库；只传路径和键名，不传明文。 */
  workspaceCredentialFilePath?: string;
  workspaceCredentialUsernameKey?: string;
  workspaceCredentialPasswordKey?: string;
  /** 普通 HTTP 请求超时，默认 120 秒 */
  requestTimeoutMs?: number;
  /** V8 代码、菜单等写请求超时，默认 60 秒 */
  writeRequestTimeoutMs?: number;
  /** 写请求响应不确定时，单次远端回读超时，默认 5 秒 */
  readbackRequestTimeoutMs?: number;
}


/** 只验证并冻结本连接的可选租户坐标，不从单次业务正文切换身份。 */
export function resolveTransportTenantTuple(config: Pick<MicroiConfig, 'osClient' | 'osClientType' | 'osClientNetwork'>): Readonly<Record<string, string>> {
  const tuple: Record<string, string> = {};
  for (const [field, key] of [['osClient', 'OsClient'], ['osClientType', 'OsClientType'], ['osClientNetwork', 'OsClientNetwork']] as const) {
    const value = config[field];
    if (value === undefined || value === '') continue;
    if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(value)) throw new Error('MCP租户坐标必须是有界ASCII标识：' + key);
    tuple[key] = value;
  }
  if ((tuple.OsClientType || tuple.OsClientNetwork) && !tuple.OsClient) throw new Error('显式Type/Network必须绑定OsClient');
  return Object.freeze(tuple);
}

export function assertTransportTenantTuple(tuple: Readonly<Record<string, string>>, payload: unknown): void {
  if (!payload || typeof payload !== 'object') return;
  const entries = payload instanceof URLSearchParams ? Array.from(payload.entries()) : Object.entries(payload);
  const seen = new Set<string>();
  for (const [key, value] of entries) {
    const canonical = ['OsClient', 'OsClientType', 'OsClientNetwork'].find(k => k.toLowerCase() === key.toLowerCase());
    if (!canonical) continue;
    if (seen.has(canonical)) throw new Error('重复MCP租户坐标：' + canonical);
    seen.add(canonical);
    if (value === undefined) continue;
    if (!Object.hasOwn(tuple, canonical)) continue; // 未配置的旧连接不改变既有请求正文语义。
    if (typeof value !== 'string' || value.toLowerCase() !== tuple[canonical].toLowerCase()) throw new Error('请求租户坐标与当前MCP连接冲突：' + canonical);
  }
}

/** SSE的显式会话坐标与后端HTTP、工具上下文共用同一元组；重复头不能降级成环境默认值。 */
export function resolveSseTenantConfig(headers: Record<string, string | string[] | undefined>, defaults: MicroiConfig): Pick<MicroiConfig, 'osClient' | 'osClientType' | 'osClientNetwork'> {
  const config: Pick<MicroiConfig, 'osClient' | 'osClientType' | 'osClientNetwork'> = {};
  for (const [field, header] of [['osClient', 'x-microi-osclient'], ['osClientType', 'x-microi-osclienttype'], ['osClientNetwork', 'x-microi-osclientnetwork']] as const) {
    const value = headers[header];
    if (value !== undefined && typeof value !== 'string') throw new Error('重复SSE租户坐标头：' + header);
    config[field] = value === undefined ? defaults[field] : value;
  }
  const tuple = resolveTransportTenantTuple(config);
  const ordinary = Object.fromEntries(['osclient', 'osclienttype', 'osclientnetwork'].filter(k => headers[k] !== undefined).map(k => [k, headers[k]]));
  assertTransportTenantTuple(tuple, ordinary);
  return config;
}

/**
 * Return token-file keys from the most specific tenant identity to legacy keys.
 * New writers use api|os|type|network even when type/network are empty, while
 * readers keep accepting the older compact api|os|type, api|os and api layouts
 * during migration. Keeping the empty segments is important: the VS Code
 * broker may intentionally leave an ambiguous legacy alias untouched.
 */
export function buildTokenFileLookupKeys(
  apiBaseUrl: string,
  osClient = '',
  osClientType = '',
  osClientNetwork = '',
): string[] {
  const apiUrl = String(apiBaseUrl || '').replace(/\/+$/, '');
  const tenant = String(osClient || '').trim();
  const tenantType = String(osClientType || '').trim();
  const tenantNetwork = String(osClientNetwork || '').trim();
  const keys: string[] = [];

  if (tenant) {
    keys.push(`${apiUrl}|${tenant}|${tenantType}|${tenantNetwork}`);
    // Login can happen before the backend reports Type/Network, so the broker
    // first stores the fresh token under the canonical untyped identity. Keep
    // that same-tenant alias in typed lookups; issuance-time arbitration below
    // prevents a stale typed exact key from winning forever.
    keys.push(`${apiUrl}|${tenant}||`);
    const compactIdentity = [apiUrl, tenant, tenantType, tenantNetwork]
      .filter(Boolean)
      .join('|');
    keys.push(compactIdentity);
    if (tenantType) {
      keys.push(`${apiUrl}|${tenant}|${tenantType}`);
    }
    keys.push(`${apiUrl}|${tenant}`);
  }
  keys.push(apiUrl);
  return Array.from(new Set(keys.filter(Boolean)));
}

export function buildMicroAppEntryUrl(apiBaseUrl: string, osClient: string, msKey: string): string {
  const apiUrl = String(apiBaseUrl || '').replace(/\/+$/, '');
  return `${apiUrl}/micro-app/${encodeURIComponent(String(osClient || '').trim())}/${encodeURIComponent(String(msKey || '').trim())}/index.html`;
}

export interface ApiResponse<T = unknown> {
  Code: number;
  Data: T;
  Msg: string;
  Total?: number;
  DataCount?: number;
  DataAppend?: {
    ReasonCode?: string;
    UserMessage?: string;
    Hint?: string;
    AppendMsg?: string;
    [key: string]: unknown;
  };
}

export interface OcrRecognizeRequest {
  FileByteBase64?: string;
  FileName?: string;
  UseDocOrientationClassify?: boolean;
  UseDocUnwarping?: boolean;
  UseTextlineOrientation?: boolean;
  TextRecScoreThresh?: number;
  ReturnWordBox?: boolean;
  RasterizePdf?: boolean;
  PdfRotation?: 0 | 90 | 180 | 270;
  ImagePreprocess?: OcrImageOptions;
  Video?: OcrVideoOptions;
}

export interface OcrImageRegion {
  X: number;
  Y: number;
  Width: number;
  Height: number;
}

export interface OcrImageOptions {
  Crop?: OcrImageRegion;
  Rotation?: 0 | 90 | 180 | 270;
  UpscaleSmallText?: boolean;
}

export interface OcrVideoOptions {
  TimesSeconds?: number[];
  FrameIndices?: number[];
  StartSeconds?: number;
  EndSeconds?: number;
  IntervalSeconds?: number;
  MaxFrames?: number;
  SourceKey?: string;
  File?: {
    FilePathName: string;
    ResourceKind?: string;
    ResourceId?: string;
    FormEngineKey?: string;
    FormDataId?: string;
    FieldId?: string;
    SysMenuId?: string;
  };
  SkipDuplicateFrames?: boolean;
}

export interface OcrRegion {
  Text?: string;
  Confidence?: number;
  Polygon?: number[][];
}

export interface OcrPage {
  PageIndex?: number;
  Text?: string;
  AverageConfidence?: number;
  Regions?: OcrRegion[];
}

export interface OcrRecognizeResult {
  TaskId?: string;
  Status?: string;
  RequestId?: string;
  Persisted?: boolean;
  Completed?: boolean;
  Provider?: string;
  TraceId?: string;
  FileName?: string;
  FileType?: string;
  Text?: string;
  AverageConfidence?: number;
  PageCount?: number;
  ElapsedMilliseconds?: number;
  ImageTransform?: {
    SourceWidth: number;
    SourceHeight: number;
    Crop: OcrImageRegion;
    Rotation: number;
    Scale: number;
    Width: number;
    Height: number;
  };
  Pages?: OcrPage[];
  TextTruncated?: boolean;
  SampledFrameCount?: number;
  RecognizedFrameCount?: number;
  VideoDurationSeconds?: number;
  Frames?: Array<{
    SampleIndex?: number;
    FrameIndex?: number;
    RequestedTimeSeconds?: number;
    TimestampSeconds?: number;
    TimestampKind?: string;
    Width?: number;
    Height?: number;
    SkippedDuplicate?: boolean;
    DuplicateOfSampleIndex?: number;
    Text?: string;
    Regions?: OcrRegion[];
  }>;
}

export interface TranslateTextRequest {
  SourceText?: string;
  SourceTexts?: string[];
  FromLang?: string;
  Lang: string;
  Format?: 'text' | 'html';
  Alternatives?: number;
}

export interface TranslateDetection {
  Language?: string;
  Confidence?: number;
}

export interface TranslateTextResult {
  Provider?: string;
  IsBatch?: boolean;
  SourceLanguage?: string;
  TargetLanguage?: string;
  Format?: string;
  TranslatedText?: string;
  TranslatedTexts?: string[];
  DetectedLanguage?: TranslateDetection;
  DetectedLanguages?: TranslateDetection[];
  Alternatives?: string[];
  AlternativeGroups?: string[][];
}

export interface TranslateLanguage {
  Code?: string;
  Name?: string;
  Targets?: string[];
}

export interface TranslateFileRequest {
  FileByteBase64: string;
  FileName: string;
  FromLang?: string;
  Lang: string;
}

export interface TranslateFileResult {
  Provider?: string;
  FileName?: string;
  ContentType?: string;
  FileByteBase64?: string;
  ByteLength?: number;
}

export interface TranslateSuggestionResult {
  Provider?: string;
  Success?: boolean;
}

export interface TranslateHealthResult {
  Provider?: string;
  Status?: string;
  Healthy?: boolean;
  SupportsBatch?: boolean;
  SupportsHtml?: boolean;
  SupportsAlternatives?: boolean;
  SupportsDetection?: boolean;
  SupportsFiles?: boolean;
  SupportsSuggestions?: boolean;
}

export interface ApplicationStreamGateTransitionRequest {
  OsClient: string;
  OsClientType: string;
  OsClientNetwork: string;
  ExpectedMode: 'LegacyOpen' | 'Drain' | 'V3Only';
  ExpectedMinProtocol: 2 | 3;
  ExpectedGateEpoch: string;
  TargetMode: 'LegacyOpen' | 'Drain' | 'V3Only';
  TargetMinProtocol: 2 | 3;
  TransitionId: string;
  Reason: string;
  DrainProofJson: string;
  DrainProofHash: string;
  ConfirmationSha256: string;
  ConfirmExecution: true;
}

export interface ApplicationAssetStreamUploadRequest {
  AppIdOrKey: string;
  VersionNo: string;
  RelativePath: string;
  ExpectedSha256: string;
  RequestId: string;
  FilePath: string;
  TimeoutMs?: number;
  ProtocolVersion?: 3;
  ExpectedGateEpoch?: string;
  RequestFingerprint?: string;
  DeliveryBatchId?: string;
  SourceManifestHash?: string;
  RuntimeManifestHash?: string;
  RouteSnapshotJson?: string;
  RouteSnapshotHash?: string;
  ExpectedCurrentVersion?: number;
  ExpectedAppVersion?: string | null;
  ExpectedPublishFence?: string;
  ExpectedPublishRowVersion?: string;
  ExpectedVersionRowVersion?: string | null;
  ExpectedActivePublishVersionId?: string | null;
  ExpectedCommittedPublishVersionId?: string | null;
}

export interface ApplicationAssetMultipartPartEvidence {
  Number: number;
  Size: number;
  Sha256: string;
  Path?: string;
  UploadedAt?: string;
}

export interface ApplicationAssetMultipartEvidence {
  SessionId: string;
  Status: string;
  ChunkSize: number;
  TotalParts: number;
  UploadedParts?: number;
  ReceivedBytes?: number;
  Total?: number;
  ProgressPercent?: number;
  Parts?: ApplicationAssetMultipartPartEvidence[];
  Completed?: boolean;
  Idempotent?: boolean;
  [key: string]: unknown;
}

export interface ApplicationAssetStreamFinalizeRequest {
  AppIdOrKey: string;
  VersionNo: string;
  EntryPath: string;
  Assets: Array<{ Path: string; Sha256: string; Size: number }>;
  PublishMode?: 'stage' | 'finalize';
  ProtocolVersion?: 3;
  ExpectedGateEpoch?: string;
  RequestId: string;
  RequestFingerprint?: string;
  DeliveryBatchId: string;
  SourceManifestHash?: string;
  ExpectedPrivateSourceManifestHash?: string | null;
  RuntimeManifestHash: string;
  RouteSnapshotJson?: string;
  RouteSnapshotHash?: string;
  ExpectedCurrentVersion?: number;
  ExpectedAppVersion?: string | null;
  ExpectedPublishFence?: string;
  ExpectedPublishRowVersion?: string;
  ExpectedVersionRowVersion?: string | null;
  ExpectedActivePublishVersionId?: string | null;
  ExpectedCommittedPublishVersionId?: string | null;
  Routes?: Array<Record<string, unknown>>;
  ChangeSummary?: string;
}

export interface MicroServiceSourceStageRequest {
  AppIdOrKey: string;
  RelativePath: string;
  ExpectedSha256: string;
  ExpectedSize: number;
  DeliveryBatchId: string;
  FilePath: string;
  MicroService?: Record<string, unknown>;
  TimeoutMs?: number;
}

export interface MicroServiceSourceFinalizeRequest {
  AppIdOrKey: string;
  DeliveryBatchId: string;
  ExpectedCurrentVersion: number;
  ExpectedAppVersion: string | null;
  ExpectedSourceManifestHash: string | null;
  SourceManifestHash: string;
  ReplacePrivateSourceOnly: true;
  Manifest: Array<{ Path: string; Sha256: string; Size: number }>;
}

export function isTenantConfigurationFailureResponse(result?: Partial<ApiResponse> | null): boolean {
  const reasonCode = String(result?.DataAppend?.ReasonCode || '').trim();
  if (/^(InvalidTenant|InvalidOsClient|TenantNotFound|TenantDisabled)$/i.test(reasonCode)) {
    return true;
  }
  const message = [result?.Msg, result?.DataAppend?.UserMessage, result?.DataAppend?.Hint]
    .filter(Boolean)
    .join(' ');
  return /无效的租户标识|租户不存在|租户.*未启用|invalid\s+(tenant|osclient)|tenant\s+not\s+found|unknown\s+tenant/i.test(message);
}

export function isAuthenticationFailureResponse(result?: Partial<ApiResponse> | null): boolean {
  if (!result || isTenantConfigurationFailureResponse(result)) { return false; }
  if (AUTH_FAILURE_CODES.has(Number(result.Code))) { return true; }

  const reasonCode = String(result.DataAppend?.ReasonCode || '').trim();
  if (/^(MissingToken|MalformedToken|MissingClaims|TenantMismatch|AuthVersionChanged|JwtExpired|SessionExpired|SessionMissing|TokenReplaced|SignatureMismatch)$/i.test(reasonCode)) {
    return true;
  }
  const message = [result.Msg, result.DataAppend?.UserMessage, result.DataAppend?.AppendMsg]
    .filter(Boolean)
    .join(' ');
  return /Token签名|Token.*(无效|失效|过期)|登录.*(无效|失效|过期)|invalid\s*token|token\s*invalid|signature\s*mismatch/i.test(message);
}

export interface ListEnvelope<T> {
  OsClient?: string;
  OsClientType?: string;
  OsClientNetwork?: string;
  List?: T[];
  Total?: number;
}

interface RequestOptions {
  /** 凭据控制面不能把请求体随 HTTP 重定向发送到另一个入口。 */
  redirect?: 'error';
  timeoutMs?: number;
  /** Ordinary JSON requests stay bounded to ten minutes unless an explicit
   * long-running streaming operation raises this ceiling. */
  maxTimeoutMs?: number;
  operationName?: string;
  /** Disable the automatic fetch -> node:http(s) replay for a non-idempotent
   * whole-request operation whose uncertain result must be resolved by its
   * caller through an authoritative readback. */
  allowNativeFallback?: boolean;
}

type AuthRecoveryStage = 'initial' | 'replacement-token' | 'broker-token' | 'credential-token';

function nextAuthRecoveryStage(stage: AuthRecoveryStage): AuthRecoveryStage {
  if (stage === 'initial') { return 'replacement-token'; }
  if (stage === 'replacement-token') { return 'broker-token'; }
  return 'credential-token';
}

export class MicroiTransportError extends Error {
  readonly kind: 'timeout' | 'network';
  readonly requestPath: string;
  readonly uncertainOutcome: boolean;

  constructor(
    message: string,
    options: {
      kind: 'timeout' | 'network';
      requestPath: string;
      uncertainOutcome: boolean;
      cause?: unknown;
    },
  ) {
    super(message, { cause: options.cause });
    this.name = 'MicroiTransportError';
    this.kind = options.kind;
    this.requestPath = options.requestPath;
    this.uncertainOutcome = options.uncertainOutcome;
  }
}

const DEFAULT_REQUEST_TIMEOUT_MS = 120_000;
const DEFAULT_WRITE_REQUEST_TIMEOUT_MS = 60_000;
const DEFAULT_READBACK_REQUEST_TIMEOUT_MS = 5_000;
const WRITE_READBACK_DELAYS_MS = [0, 300, 800, 1_500, 3_000];
const DEFAULT_STREAM_UPLOAD_TIMEOUT_MS = 30 * 60_000;
const MAX_STREAM_UPLOAD_TIMEOUT_MS = 2 * 60 * 60_000;
const LEGACY_APPLICATION_ASSET_STREAM_MAX_BYTES = 128 * 1024 * 1024;
const DEFAULT_APPLICATION_ASSET_MULTIPART_CHUNK_BYTES = 16 * 1024 * 1024;
const OCR_REQUEST_TIMEOUT_MS = 315_000;
const TRANSLATE_REQUEST_TIMEOUT_MS = 315_000;
const MENU_JSON_ARRAY_FIELDS = new Set([
  'MoreBtns',
  'FormBtns',
  'BatchSelectMoreBtns',
  'PageTabs',
  'ExportMoreBtns',
  'PageBtns',
  'SearchFieldIds',
  'TableDiyFieldIds',
  'SelectFields',
  'SortFieldIds',
  'NotShowFields',
  'StatisticsFields',
  'MobileListFields',
  'CardTitleTagFields',
  'CardBottomTagFields',
]);

function resolveTimeoutMs(
  value: unknown,
  fallback: number,
  maximum = 10 * 60_000,
): number {
  const parsed = Number(value);
  const safeMaximum = Number.isFinite(maximum) && maximum >= 1_000
    ? Math.round(maximum)
    : 10 * 60_000;
  if (!Number.isFinite(parsed) || parsed < 1_000) {
    return Math.min(safeMaximum, fallback);
  }
  return Math.min(safeMaximum, Math.round(parsed));
}

function resolveStreamUploadTimeoutMs(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 1_000) return DEFAULT_STREAM_UPLOAD_TIMEOUT_MS;
  return Math.min(MAX_STREAM_UPLOAD_TIMEOUT_MS, Math.round(parsed));
}

function buildMultipartFileBody(
  fields: Record<string, string>,
  filePath: string,
  fileName: string,
  boundary: string,
  contentEncoding?: 'gzip',
): { body: Readable; contentLength: number } {
  const chunks: Buffer[] = [];
  for (const [name, value] of Object.entries(fields)) {
    chunks.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
      'utf8',
    ));
  }
  chunks.push(Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${fileName}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
    'utf8',
  ));
  const prefix = Buffer.concat(chunks);
  const suffix = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
  const fileSize = fs.statSync(filePath).size;

  async function* streamParts(): AsyncGenerator<Buffer> {
    yield prefix;
    const fileStream = fs.createReadStream(filePath);
    const transportStream = contentEncoding === 'gzip'
      ? fileStream.pipe(createGzip())
      : fileStream;
    for await (const chunk of transportStream) {
      yield Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    }
    yield suffix;
  }

  return {
    body: Readable.from(streamParts()),
    contentLength: prefix.length + fileSize + suffix.length,
  };
}

async function sha256LocalFileRange(
  filePath: string,
  start: number,
  length: number,
): Promise<string> {
  const hash = crypto.createHash('sha256');
  if (length > 0) {
    const stream = fs.createReadStream(filePath, {
      start,
      end: start + length - 1,
    });
    for await (const chunk of stream) hash.update(chunk);
  }
  return hash.digest('hex');
}

function applicationAssetV3ProtocolPayload(
  data: ApplicationAssetStreamUploadRequest,
): Record<string, string | null | number> {
  if (data.ProtocolVersion !== 3) return {};
  return {
    ProtocolVersion: 3,
    PublishMode: 'stage',
    ExpectedGateEpoch: String(data.ExpectedGateEpoch ?? ''),
    RequestFingerprint: String(data.RequestFingerprint ?? ''),
    DeliveryBatchId: String(data.DeliveryBatchId ?? ''),
    SourceManifestHash: String(data.SourceManifestHash ?? ''),
    RuntimeManifestHash: String(data.RuntimeManifestHash ?? ''),
    RouteSnapshotJson: String(data.RouteSnapshotJson ?? ''),
    RouteSnapshotHash: String(data.RouteSnapshotHash ?? ''),
    ExpectedCurrentVersion: Number(data.ExpectedCurrentVersion),
    ExpectedAppVersion: data.ExpectedAppVersion ?? null,
    ExpectedPublishFence: String(data.ExpectedPublishFence ?? ''),
    ExpectedPublishRowVersion: String(data.ExpectedPublishRowVersion ?? ''),
    ExpectedVersionRowVersion: data.ExpectedVersionRowVersion ?? null,
    ExpectedActivePublishVersionId: data.ExpectedActivePublishVersionId ?? null,
    ExpectedCommittedPublishVersionId: data.ExpectedCommittedPublishVersionId ?? null,
  };
}

function normalizeCodeForComparison(value: unknown): string {
  return String(value ?? '').replace(/\r\n/g, '\n').trim();
}

function apiEngineV8LimitValue(value: ApiEngine | undefined): number {
  if (value?.V8Limit !== undefined && value.V8Limit !== null) {
    return Number(value.V8Limit) === 1 ? 1 : 0;
  }
  if (value?.V8Unlimited !== undefined && value.V8Unlimited !== null) {
    return Number(value.V8Unlimited) === 1 ? 0 : 1;
  }
  return 0;
}

/** Normalize sys_apiengine.ApiRoutes to its canonical semicolon-separated form. */
function normalizeApiEngineRoutes(value: string | string[] | undefined): string | undefined {
  if (value === undefined) return undefined;
  const items = (Array.isArray(value) ? value : String(value).split(';'))
    .map((route) => String(route || '').trim())
    .filter(Boolean);
  return Array.from(new Set(items.map((route) => route.toLowerCase())))
    .map((normalized) => items.find((route) => route.toLowerCase() === normalized) || normalized)
    .join(';');
}

function stripMenuRuntimeFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripMenuRuntimeFields);
  if (!value || typeof value !== 'object') return value;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([key]) => !key.startsWith('_'))
    .sort(([left], [right]) => left.localeCompare(right));
  return Object.fromEntries(entries.map(([key, item]) => [key, stripMenuRuntimeFields(item)]));
}

function canonicalMenuJson(value: unknown): string | undefined {
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    return JSON.stringify(stripMenuRuntimeFields(parsed));
  } catch {
    return undefined;
  }
}

function modulePatchMatches(
  expected: Record<string, unknown>,
  actual: Record<string, unknown>,
): { matched: boolean; mismatches: string[] } {
  const ignoredFields = new Set(['OsClient', 'ModuleId', 'Id']);
  const mismatches: string[] = [];

  for (const [field, expectedValue] of Object.entries(expected)) {
    if (ignoredFields.has(field) || expectedValue === undefined) continue;
    const actualValue = actual[field];
    if (MENU_JSON_ARRAY_FIELDS.has(field) || field === 'ViewSchema') {
      const expectedJson = canonicalMenuJson(expectedValue);
      const actualJson = canonicalMenuJson(actualValue);
      if (!expectedJson || !actualJson || expectedJson !== actualJson) {
        mismatches.push(field);
      }
      continue;
    }
    if (String(expectedValue ?? '') !== String(actualValue ?? '')) {
      mismatches.push(field);
    }
  }

  return { matched: mismatches.length === 0, mismatches };
}

export interface DbTable {
  Id: string;
  Name: string;
  Description: string;
  Fields?: DbField[];
  _Fields?: DbField[];
}

export interface DbSchemaReadOptions {
  detail?: 'summary' | 'fields';
  tableName?: string;
  tableNames?: string[];
  fieldNames?: string[];
}

export interface DbField {
  Name: string;
  Label: string;
  Description: string;
  Type: string;
  Component: string;
  IsPrimaryKey?: boolean;
  AllowNull?: boolean;
}

export interface TableIndexInfo {
  Key_name: string;
  Column_name: string;
  Non_unique: number;
  Index_type?: string;
  Seq_in_index?: number;
  Is_primary?: number;
  Name?: string;
  Columns?: string[];
  IsUnique?: boolean;
  IsPrimary?: boolean;
}

export interface ApiEngine {
  Id: string;
  ApiName: string;
  ApiEngineKey: string;
  ApiAddress: string;
  /** Semicolon-separated compatibility routes owned by the same API engine. */
  ApiRoutes?: string;
  Category: string;
  ApiV8Code?: string;
  SourceSha256?: string;
  Code?: string;
  ApiRemark?: string;
  Description?: string;
  V8Limit?: number;
  /** @deprecated Compatibility alias returned by older servers. Prefer V8Limit. */
  V8Unlimited?: number;
  ResponseType?: 'JSON' | 'String' | 'File' | 'HTML' | 'Stream' | string;
  Version?: string;
  ChangeHistory?: string;
  UpdateTime?: string;
}

export interface V8Event {
  SourceSha256?: string;
  Id: string;
  FormEngineKey: string;
  Description: string;
  EventType: string;
  EventName?: string;
  V8Code?: string;
  Code?: string;
  TableName?: string;
  Version?: string;
  UpdateTime?: string;
}

export interface WorkflowNodeV8Event {
  Id: string;
  FlowDesignId: string;
  FlowName?: string;
  NodeId: string;
  NodeName?: string;
  NodeType?: string;
  EventType: string;
  EventName?: string;
  V8Code?: string;
  Code?: string;
  Version?: string;
  UpdateTime?: string;
}

export interface WorkflowV8EventListData {
  OsClient?: string;
  Flows?: Array<Record<string, unknown>>;
  Nodes?: Array<Record<string, unknown>>;
  Lines?: Array<Record<string, unknown>>;
  List?: WorkflowNodeV8Event[];
  Total?: number;
}

export interface MongodbLogQuery {
  keyword?: string;
  type?: string;
  level?: number;
  searchMonth?: string;
  pageIndex?: number;
  pageSize?: number;
}

export interface MongodbLogWrite {
  type?: string;
  title: string;
  content: string;
  level?: number;
  api?: string;
  param?: string;
  remark?: string;
  otherInfo?: string;
  timer?: number;
  result?: string;
  appId?: string;
}

export type SystemObservabilityQueryAction =
  | 'Capabilities'
  | 'Snapshot'
  | 'Logs'
  | 'LogTypes'
  | 'LogStats'
  | 'Signal'
  | 'Trace'
  | 'ApiRank'
  | 'AppLogs'
  | 'PlatformStats'
  | 'SecurityData'
  | 'TrafficHistory'
  | 'TrafficDetails'
  | 'HistoricalDashboard'
  | 'Memory'
  | 'MemoryIncidents'
  | 'MemoryIncident'
  | 'ResourceNodes'
  | 'ResourceHistory'
  | 'NodeIo'
  | 'NodeIoProcesses'
  | 'CollectionPolicy'
  | 'DatabasePools'
  | 'DatabasePoolRecovery';

export type SystemObservabilityManageAction = 'BlockIp' | 'UnblockIp' | 'ResetDatabasePools';

export interface SystemObservabilityQuery extends Record<string, unknown> {
  Action: SystemObservabilityQueryAction;
}

export interface SystemObservabilityManage extends Record<string, unknown> {
  Action: SystemObservabilityManageAction;
  Ip?: string;
}

export interface UserAccessKeyRecord {
  Id: string;
  Name?: string;
  KeyPrefix?: string;
  Scopes?: string;
  AllowedRoutes?: string;
  AllowedTableNames?: string;
  AllowedApiEngineKeys?: string;
  AllowedDataSourceKeys?: string;
  ExpiresAt?: string | null;
  State?: number;
  RevokedAt?: string;
  LastUsedAt?: string;
  LastUsedDid?: string;
  UseCount?: number;
  Remark?: string;
  CreateTime?: string;
}

export interface CreateUserAccessKeyInput {
  name: string;
  scopes?: string[];
  allowedRoutes: string[];
  redirectPath?: string;
  allowedTableNames: string[];
  allowedApiEngineKeys?: string[];
  allowedDataSourceKeys?: string[];
  expiresAt?: string;
  remark?: string;
}

export interface CreateUserAccessKeyResult {
  /** Plaintext credential. The backend returns it exactly once. */
  AccessKey: string;
  LoginPath?: string;
  Record?: UserAccessKeyRecord;
}

export interface PlaywrightEngineInfo {
  Id: string;
  ApiName: string;
  ApiEngineKey: string;
  Category: string;
  ApiAddress: string;
  ApiRoutes?: string;
  ApiRemark: string;
  AllowAnonymous: number;
  StopHttp: number;
  IsEnable: number;
  UpdateTime?: string;
}

export interface PlaywrightModuleInfo {
  Id: string;
  Name: string;
  ParentId: string;
  DiyTableId: string;
  DiyTableName: string;
  Url: string;
  ComponentName: string;
  ComponentPath: string;
  OpenType: string;
  Display: number;
  AppDisplay: number;
  Sort: number;
  Icon: string;
  UpdateTime?: string;
}

export interface PlaywrightContextData {
  OsClient: string;
  ApiBaseUrl?: string;
  Keyword?: string;
  Engines: PlaywrightEngineInfo[];
  Modules: PlaywrightModuleInfo[];
  RecommendedEnv?: Record<string, string>;
  Summary?: {
    EngineCount?: number;
    PublicEngineCount?: number;
    ProtectedEngineCount?: number;
    ModuleCount?: number;
    PageSize?: number;
  };
  Warnings?: string[];
}

/**
 * Microi 后端 HTTP 客户端
 * - RSA 加密登录（与 Microi 前端 JSEncrypt 兼容）
 * - JWT 自动刷新
 */
export class MicroiClient {
  // 同一客户端的并发调用共享正在等待的任务；网络结束后仍由磁盘 journal 负责跨进程恢复。
  private readonly privateFileOperations = new Map<string, Promise<ApiResponse>>();
  private config: MicroiConfig;
  private readonly tenantTuple: Readonly<Record<string, string>>;
  private token = '';
  private sharedSessionEntry?: string;
  private refreshTimer?: ReturnType<typeof setInterval>;
  private rsaPublicKey: string;
  private readonly did: string;
  private readonly requestTimeoutMs: number;
  private readonly writeRequestTimeoutMs: number;
  private readonly readbackRequestTimeoutMs: number;
  /** 同一时刻只允许一个刷新请求在飞 */
  private inflightRefresh?: Promise<boolean>;
  /** 同一时刻只允许一条完整身份恢复链路，避免并发重登或重复写恢复请求。 */
  private inflightAuthRecovery?: Promise<boolean>;
  /** 刷新签发的替代 Token 仍被拒绝时，凭据恢复阶段也必须 single-flight。 */
  private inflightCredentialRecovery?: Promise<boolean>;

  constructor(config: MicroiConfig) {
    this.tenantTuple = resolveTransportTenantTuple(config);
    this.config = { ...config };
    this.reloadWorkspaceCredentials();
    this.rsaPublicKey = config.rsaPublicKey || DEFAULT_LOGIN_RSA_PUBLIC_KEY;
    this.did = resolveMcpDid(process.env.MICROI_MCP_DID, os.hostname());
    this.requestTimeoutMs = resolveTimeoutMs(
      config.requestTimeoutMs ?? process.env.MICROI_MCP_HTTP_TIMEOUT_MS,
      DEFAULT_REQUEST_TIMEOUT_MS,
    );
    this.writeRequestTimeoutMs = resolveTimeoutMs(
      config.writeRequestTimeoutMs ?? process.env.MICROI_MCP_WRITE_TIMEOUT_MS,
      DEFAULT_WRITE_REQUEST_TIMEOUT_MS,
    );
    this.readbackRequestTimeoutMs = resolveTimeoutMs(
      config.readbackRequestTimeoutMs ?? process.env.MICROI_MCP_READBACK_TIMEOUT_MS,
      DEFAULT_READBACK_REQUEST_TIMEOUT_MS,
    );
    // 如果直接传入 token，跳过登录流程
    if (config.token) {
      this.token = normalizeAuthorizationToken(config.token);
    }
    this.followExactSession(true);
  }

  /** Header始终来自冻结连接，所有传输分支和续签共享，不信任请求覆盖。 */
  private tenantHeaders(): Record<string, string> { return { ...this.tenantTuple }; }

  /** 引用只绑定当前真实连接/会话；不保存或回传凭据，续签后旧引用自然失效。 */
  getContextIdentity(): string {
    this.followExactSession();
    if (!this.token) return '';
    try {
      const payload = JSON.parse(Buffer.from(this.token.split('.')[1] || '', 'base64url').toString('utf8'));
      if (typeof payload.exp === 'number' && payload.exp * 1000 <= Date.now()) return '';
    } catch { /* 不假定所有历史会话都是 JWT；身份验证继续交给服务端。 */ }
    return crypto.createHash('sha256').update(JSON.stringify([
      this.config.apiBaseUrl.replace(/\/+$/, ''),
      this.config.osClient ?? '', this.config.osClientType ?? '', this.config.osClientNetwork ?? '',
      this.config.username ?? '', this.token,
    ])).digest('hex');
  }

  private assertTenantRequest(reqPath: string, ...payloads: unknown[]): void {
    for (const payload of payloads) assertTransportTenantTuple(this.tenantTuple, payload);
    const endpoint = new URL(reqPath, this.config.apiBaseUrl);
    assertTransportTenantTuple(this.tenantTuple, endpoint.searchParams);
    const pathCoordinates = new URLSearchParams();
    for (const m of endpoint.pathname.matchAll(/--(OsClient(?:Type|Network)?)--([^/]*?)(?=--|$)/gi)) pathCoordinates.append(m[1], decodeURIComponent(m[2]));
    assertTransportTenantTuple(this.tenantTuple, pathCoordinates);
  }

  /** RSA 加密（PKCS1_PADDING，兼容 Microi 前端 JSEncrypt） */
  private rsaEncrypt(plainText: string): string {
    const publicKey = (this.rsaPublicKey || '').trim();
    if (!publicKey) {
      return plainText;
    }
    const encrypted = crypto.publicEncrypt(
      { key: publicKey, padding: crypto.constants.RSA_PKCS1_PADDING },
      Buffer.from(plainText, 'utf-8'),
    );
    return encrypted.toString('base64');
  }

  /** 外部更新 token（由 VS Code 扩展 token 文件同步） */
  updateToken(newToken: string): void {
    this.token = normalizeAuthorizationToken(newToken);
  }

  /** 登录并获取 JWT token（若已有 token 则直接启动刷新）
   *  注意：即便传入了 token（来自 VS Code 扩展的 token 文件），也始终启动 MCP 自身的自动刷新作为兜底，
   *  避免 VS Code 关闭时 token 不再续期导致 MCP 调用失败。
   */
  async login(_options?: { skipAutoRefresh?: boolean }): Promise<void> {
    // 若通过 token 初始化，跳过登录
    if (this.token) {
      this.startAutoRefresh();
      console.error('[microi-mcp] Using provided token (auto-refresh enabled)');
      return;
    }

    this.reloadWorkspaceCredentials();
    if (!this.config.username || !this.config.password) {
      throw new Error('Login credentials are unavailable from environment or workspace protected storage');
    }
    const encryptedPwd = this.rsaEncrypt(this.config.password);

    const loginBody = new URLSearchParams();
    loginBody.append('Account', this.config.username);
    loginBody.append('Pwd', encryptedPwd);
    for (const [key, value] of Object.entries(this.tenantTuple)) loginBody.append(key, value);
    loginBody.append('_ClientType', 'MCP');

    const res = await fetch(`${this.config.apiBaseUrl}${API.LOGIN}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        did: this.did,
        ...this.tenantHeaders(),
      },
      body: loginBody.toString(),
    });

    const token = res.headers.get('authorization') || '';
    const text = await res.text();
    if (!res.ok || !text) {
      throw new Error(`Login failed: HTTP ${res.status} — ${text?.slice(0, 200) || 'empty response'}`);
    }
    let json: ApiResponse;
    try {
      json = JSON.parse(text) as ApiResponse;
    } catch {
      throw new Error(`Login failed: invalid JSON — ${text.slice(0, 200)}`);
    }

    if (json.Code !== 1) {
      throw new Error(`Login failed: ${json.Msg || 'Unknown error'}`);
    }
    if (!token) {
      throw new Error('Login succeeded but no token in response header');
    }

    this.token = normalizeAuthorizationToken(token);
    this.startAutoRefresh();
    console.error('[microi-mcp] Login successful');
  }

  /** 每小时检查一次长效 Token，仅在临近到期时换新，避免多 MCP 进程竞争刷新。 */
  private startAutoRefresh(): void {
    if (this.refreshTimer) clearInterval(this.refreshTimer);
    this.refreshTimer = setInterval(() => {
      if (shouldRefreshAuthorizationToken(this.token)) {
        this.refreshTokenNow().catch((e) => console.error('[microi-mcp] Token refresh failed:', e));
      }
    }, 60 * 60 * 1000);
  }

  /** 立即调用 /api/SysUser/RefreshToken 以旧换新；成功后回写 token 文件。
   *  并发请求会复用同一个 in-flight Promise。
   */
  async refreshTokenNow(): Promise<boolean> {
    this.followExactSession();
    if (this.inflightRefresh) return this.inflightRefresh;
    if (!this.token) return false;
    const requestToken = this.token;
    this.inflightRefresh = (async () => {
      try {
        const res = await fetch(`${this.config.apiBaseUrl}${API.REFRESH_TOKEN}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${requestToken}`,
            did: resolveSessionDid(requestToken, this.did),
            ...this.tenantHeaders(),
          },
          // 同时把旧 token 放在 body 里（后端 SysUserController.RefreshToken 兼容两种位置）
          body: JSON.stringify({
            authorization: requestToken,
            ...this.tenantHeaders(),
            _ClientType: 'MCP',
          }),
        });
        const newToken = res.headers.get('authorization');
        const text = await res.text();
        let json: ApiResponse | null = null;
        try { json = JSON.parse(text) as ApiResponse; } catch { /* ignore */ }
        if (newToken && json?.Code === 1) {
          if (this.acceptResponseSession(requestToken, newToken)) console.error('[microi-mcp] Token refreshed');
          return true;
        }
        console.error(`[microi-mcp] Refresh rejected: Code=${json?.Code} Msg=${json?.Msg || ''}`);
        return false;
      } catch (e) {
        console.error('[microi-mcp] Refresh request error:', e);
        return false;
      } finally {
        this.inflightRefresh = undefined;
      }
    })();
    return this.inflightRefresh;
  }

  /** 从 token 文件重新读取（VS Code 扩展可能刚刚写入了新 token）。返回是否更新了 this.token。 */
  reloadTokenFromFile(): boolean {
    const filePath = this.config.tokenFilePath;
    if (!filePath) return false;
    try {
      const tokens = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as Record<string, string>;
      const lookupKeys = buildTokenFileLookupKeys(
        this.config.apiBaseUrl,
        this.config.osClient,
        this.config.osClientType,
        this.config.osClientNetwork,
      );
      const apiKey = String(this.config.apiBaseUrl || '').replace(/\/+$/, '');
      const tenantKeys = this.config.osClient
        ? lookupKeys.filter(key => key !== apiKey)
        : lookupKeys;
      const fileToken = selectPreferredAuthorizationTokenFromCandidates(
        tenantKeys.map(key => unprotectSessionToken(tokens[key])),
      ) || unprotectSessionToken(tokens[apiKey]);
      const normalizedFileToken = normalizeAuthorizationToken(fileToken);
      if (normalizedFileToken && normalizedFileToken !== this.token) {
        this.token = normalizedFileToken;
        return true;
      }
    } catch { /* ignore */ }
    return false;
  }

  private followExactSession(initial = false): void {
    const { tokenFilePath, osClient, osClientType, osClientNetwork, apiBaseUrl } = this.config;
    if (!this.config.followSharedSession || !tokenFilePath || !osClient) return;
    try {
      const [key] = buildTokenFileLookupKeys(apiBaseUrl, osClient, osClientType, osClientNetwork);
      const tokens = JSON.parse(fs.readFileSync(tokenFilePath, 'utf8'));
      const entry = tokens[key];
      if (typeof entry !== 'string' || entry === this.sharedSessionEntry) return;
      const token = normalizeAuthorizationToken(unprotectSessionToken(entry));
      if (!token) return;
      this.sharedSessionEntry = entry;
      if (!initial || !this.token) this.token = token;
    } catch { /* 短暂读不到共享文件时保留当前会话。 */ }
  }

  private acceptResponseSession(requestToken: string, responseToken: string | null): boolean {
    if (!responseToken) return false;
    this.followExactSession();
    if (this.token !== requestToken) return false;
    this.token = normalizeAuthorizationToken(responseToken);
    this.writeTokenToFile();
    return true;
  }

  /** 把当前 token 回写到 token 文件（保持与 VS Code 扩展同步） */
  private writeTokenToFile(): void {
    const filePath = this.config.tokenFilePath;
    if (!filePath || !this.token) return;
    const lockPath = `${filePath}.lock`;
    const stagingPath = `${filePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
    let lock: number | undefined;
    const candidate = this.token;
    try {
      const dir = path.dirname(filePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      lock = fs.openSync(lockPath, 'wx', 0o600);
      fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, createdAt: Date.now() }), 'utf8');
      // CLI 显式导入与 MCP 回写共用文件锁。旧请求的迟到续签不能覆盖新选中的账号。
      this.followExactSession();
      if (candidate !== this.token) return;
      let tokens: Record<string, string> = {};
      try {
        tokens = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as Record<string, string>;
        if (!tokens || typeof tokens !== 'object' || Array.isArray(tokens)) return;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return;
      }
      const tokenKeys = buildTokenFileLookupKeys(
        this.config.apiBaseUrl,
        this.config.osClient,
        this.config.osClientType,
        this.config.osClientNetwork,
      );
      const tokenKey = tokenKeys[0];
      if (!tokenKey) return;
      // Linux 的新会话始终留在 Secret Service；环境注入登录也不能落盘明文 Token。
      tokens[tokenKey] = process.platform === 'linux' || tokenKeys.some(key => isProtectedSessionToken(tokens[key])) ? protectSessionToken(this.token) : this.token;
      fs.writeFileSync(stagingPath, JSON.stringify(tokens, null, 2), { encoding: 'utf-8', mode: 0o600 });
      fs.renameSync(stagingPath, filePath);
      this.sharedSessionEntry = tokens[tokenKey];
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') console.error('[microi-mcp] Write token file failed:', e);
    } finally {
      if (lock !== undefined) {
        try { if (fs.existsSync(stagingPath)) fs.unlinkSync(stagingPath); } catch { /* best effort */ }
        try { fs.closeSync(lock); } catch { /* best effort */ }
        try { fs.unlinkSync(lockPath); } catch { /* best effort */ }
      }
    }
  }

  private async requestVsCodeCredentialRecovery(failedToken: string): Promise<boolean> {
    const recoveryDir = this.config.authRecoveryRequestDir;
    const tokenFilePath = this.config.tokenFilePath;
    if (!recoveryDir || !tokenFilePath) { return false; }

    try {
      if (!fs.existsSync(recoveryDir)) fs.mkdirSync(recoveryDir, { recursive: true });
      const apiBaseUrl = this.config.apiBaseUrl.replace(/\/+$/, '');
      const osClient = this.config.osClient || '';
      const osClientType = this.config.osClientType || '';
      const osClientNetwork = this.config.osClientNetwork || '';
      const identity = `${apiBaseUrl}|${osClient}|${osClientType}|${osClientNetwork}`;
      // 同一租户可能被多个编辑器/MCP 进程同时使用。请求文件必须唯一，
      // 避免 Windows 上 rename 覆盖既有文件失败而让其中一个进程失去恢复机会。
      const identityHash = crypto.createHash('sha256').update(identity).digest('hex').slice(0, 24);
      const fileName = `${identityHash}-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.json`;
      const requestPath = path.join(recoveryDir, fileName);
      const tempPath = `${requestPath}.${process.pid}.tmp`;
      const payload = {
        version: 1,
        apiBaseUrl,
        osClient,
        osClientType,
        osClientNetwork,
        requestedAt: Date.now(),
        failedTokenHash: crypto.createHash('sha256').update(failedToken || '').digest('hex'),
      };
      fs.writeFileSync(tempPath, JSON.stringify(payload), { encoding: 'utf-8', mode: 0o600 });
      fs.renameSync(tempPath, requestPath);

      // 扩展宿主每秒处理恢复请求；这里只等待 token 文件出现不同值，不读取任何密码。
      for (let attempt = 0; attempt < 40; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 250));
        if (this.reloadTokenFromFile()) {
          console.error('[microi-mcp] Token recovered by VS Code SecretStorage broker');
          return true;
        }
      }
    } catch (e) {
      console.error('[microi-mcp] VS Code credential recovery request failed:', e);
    }
    return false;
  }

  /** 检测 token 身份失效响应，若是则尝试恢复 token。
   *  恢复策略：1) 重新读取 token 文件（VS Code 扩展可能刚写入新 token）；
   *           2) 若 token 没变化或仍失效，调用 RefreshToken API 主动刷新；
   *           3) 仍失败且 MCP 独立配置了凭据时重新登录；
   *           4) VS Code 托管模式写入无密请求，由扩展通过 SecretStorage 重登。
   *  返回 true 表示 token 已更新，调用方可重试请求。
   */
  private async tryRecoverFromAuthFailure(
    rejectedToken: string,
    credentialOnly = false,
  ): Promise<boolean> {
    // 其它并发请求已更新了当前 Token，直接复用新状态。
    if (this.token && rejectedToken && this.token !== rejectedToken) { return true; }

    if (credentialOnly) {
      if (this.inflightCredentialRecovery) { return this.inflightCredentialRecovery; }
      const primaryRecovery = this.inflightAuthRecovery;
      this.inflightCredentialRecovery = (async () => {
        // 若首段刷新仍在飞，先等它收敛；只要它已换成其它 Token，当前请求可直接重试。
        if (primaryRecovery) { await primaryRecovery; }
        if (this.token && rejectedToken && this.token !== rejectedToken) { return true; }
        return this.tryRecoverFromAuthFailureCore(rejectedToken, true);
      })();
      try {
        return await this.inflightCredentialRecovery;
      } finally {
        this.inflightCredentialRecovery = undefined;
      }
    }

    // 更强的凭据恢复已在执行时，首段请求应复用它，不再并发刷新。
    if (this.inflightCredentialRecovery) { return this.inflightCredentialRecovery; }
    if (this.inflightAuthRecovery) { return this.inflightAuthRecovery; }
    this.inflightAuthRecovery = this.tryRecoverFromAuthFailureCore(rejectedToken, false);
    try {
      return await this.inflightAuthRecovery;
    } finally {
      this.inflightAuthRecovery = undefined;
    }
  }

  private async tryRecoverFromAuthFailureCore(
    failedToken: string,
    credentialOnly: boolean,
  ): Promise<boolean> {
    if (this.token && failedToken && this.token !== failedToken) { return true; }
    // 1. 先尝试读文件，可能 VS Code 已经刷过了
    if (this.reloadTokenFromFile()) {
      console.error('[microi-mcp] Token reloaded from file after auth failure');
      return true;
    }
    // 2. 只有首段恢复才允许主动刷新。刷新签发的 Token 若立即被拒绝，
    // 第二段必须跳过 RefreshToken，否则会在同一枚无效 Token 上循环。
    if (!credentialOnly && await this.refreshTokenNow()) return true;
    // 3. 优先重新读取工作区 DPAPI 保险库（密码可能刚由 VS Code/CLI 更新），
    // 再使用内存凭据重新登录。明文不会进入 MCP 配置或环境变量。
    this.reloadWorkspaceCredentials();
    if (this.config.username && this.config.password) {
      try {
        this.token = '';
        await this.login();
        if (this.token && this.token !== failedToken) {
          this.writeTokenToFile();
          console.error('[microi-mcp] Re-logged in after auth failure');
          return true;
        }
      } catch (e) {
        this.token = failedToken;
        console.error('[microi-mcp] Re-login failed:', e);
      }
    }
    // 4. VS Code 托管模式：请求扩展宿主使用 SecretStorage 重登。
    return this.requestVsCodeCredentialRecovery(failedToken);
  }

  private reloadWorkspaceCredentials(): boolean {
    const credentials = readWorkspaceCredentials({
      filePath: this.config.workspaceCredentialFilePath,
      usernameKey: this.config.workspaceCredentialUsernameKey,
      passwordKey: this.config.workspaceCredentialPasswordKey,
    });
    if (!credentials) { return false; }
    this.config.username = credentials.username;
    this.config.password = credentials.password;
    return true;
  }

  /** 通用 POST 请求（自动处理 token 失效：刷新后重试一次） */
  private async post<T = unknown>(
    reqPath: string,
    body: unknown,
    options: RequestOptions = {},
  ): Promise<ApiResponse<T>> {
    return this.requestJson<T>('POST', reqPath, body, undefined, 'initial', options);
  }

  /** 通用 GET 请求（自动处理 token 失效：刷新后重试一次） */
  private async get<T = unknown>(
    reqPath: string,
    params?: Record<string, string>,
    options: RequestOptions = {},
  ): Promise<ApiResponse<T>> {
    return this.requestJson<T>('GET', reqPath, undefined, params, 'initial', options);
  }

  private async requestJson<T = unknown>(
    method: 'GET' | 'POST',
    reqPath: string,
    body?: unknown,
    params?: Record<string, string>,
    authRecoveryStage: AuthRecoveryStage = 'initial',
    options: RequestOptions = {},
  ): Promise<ApiResponse<T>> {
    this.assertTenantRequest(reqPath, body, params);
    let url = `${this.config.apiBaseUrl}${reqPath}`;
    if (method === 'GET' && params) {
      const qs = new URLSearchParams(params).toString();
      if (qs) url += `?${qs}`;
    }

    this.followExactSession();
    const requestToken = this.token;
    const headers: Record<string, string> = { Authorization: `Bearer ${requestToken}`, did: resolveSessionDid(requestToken, this.did) };
    Object.assign(headers, this.tenantHeaders());
    if (method === 'POST') headers['Content-Type'] = 'application/json';

    const timeoutMs = resolveTimeoutMs(
      options.timeoutMs,
      this.requestTimeoutMs,
      options.maxTimeoutMs,
    );
    const operationName = options.operationName || `${method} ${reqPath}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Pick<Response, 'status' | 'statusText' | 'ok' | 'headers'>;
    let text: string;
    const jsonBody = method === 'POST' ? JSON.stringify(body ?? {}) : undefined;
    try {
      await reportOperation(reqPath, method);
      const fetchResponse = await fetch(url, {
        method,
        headers,
        ...(options.redirect ? { redirect: options.redirect } : {}),
        signal: controller.signal,
        ...(jsonBody !== undefined ? { body: jsonBody } : {}),
      });
      res = fetchResponse;
      text = await fetchResponse.text();
    } catch (error) {
      const isTimeout = controller.signal.aborted;
      if (isTimeout) {
        throw new MicroiTransportError(
          `${operationName} 请求超时（${timeoutMs}ms）`,
          {
            kind: 'timeout',
            requestPath: reqPath,
            uncertainOutcome: method === 'POST',
            cause: error,
          },
        );
      }

      if (options.allowNativeFallback === false || (method === 'POST' && options.allowNativeFallback !== true)) {
        throw new MicroiTransportError(
          `${operationName} 网络请求失败：fetch=${error instanceof Error ? error.message : String(error)}；`
          + '已禁用非幂等传输重放',
          {
            kind: 'network',
            requestPath: reqPath,
            uncertainOutcome: method === 'POST',
            cause: error,
          },
        );
      }

      // Undici fetch can be reset by reverse proxies for otherwise valid JSON
      // requests (notably the bounded MicroService compatibility publisher).
      // Reuse the exact serialized body through node:http(s); callers retain
      // their existing CAS/readback guards for uncertain POST outcomes.
      try {
        await new Promise(resolve => setTimeout(resolve, 250));
        const nativeResponse = await this.requestJsonNative(
          method,
          url,
          headers,
          jsonBody,
          timeoutMs,
        );
        res = nativeResponse.res;
        text = nativeResponse.text;
      } catch (nativeError) {
        const fetchMessage = error instanceof Error ? error.message : String(error);
        const nativeMessage = nativeError instanceof Error ? nativeError.message : String(nativeError);
        throw new MicroiTransportError(
          `${operationName} 网络请求失败：fetch=${fetchMessage}；native=${nativeMessage}`,
          {
            kind: 'network',
            requestPath: reqPath,
            uncertainOutcome: method === 'POST',
            cause: nativeError,
          },
        );
      }
    } finally {
      clearTimeout(timer);
    }

    this.acceptResponseSession(requestToken, res.headers.get('authorization'));

    // HTTP 401 → 首段允许刷新；后续阶段只允许凭据恢复。
    // Broker 第一次可能只同步 VS Code 已有的不同 Token；若它也被拒绝，
    // 再提交一次它的失败哈希，扩展就能安全确认需要 SecretStorage 重登。
    if (res.status === 401 && authRecoveryStage !== 'credential-token') {
      const credentialOnly = authRecoveryStage !== 'initial';
      if (credentialOnly) {
        console.error('[microi-mcp] Replacement token was rejected; escalating to credential recovery');
      }
      if (await this.tryRecoverFromAuthFailure(requestToken, credentialOnly)) {
        return this.requestJson<T>(
          method,
          reqPath,
          body,
          params,
          nextAuthRecoveryStage(authRecoveryStage),
          options,
        );
      }
      throw new Error(`HTTP 401 Unauthorized — token recovery failed: ${text.slice(0, 200)}`);
    }

    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText} — ${text.slice(0, 200)}`);
    }
    if (!text) {
      throw new Error(`HTTP ${res.status} — empty response body`);
    }
    let parsed: ApiResponse<T>;
    try {
      parsed = JSON.parse(text) as ApiResponse<T>;
    } catch {
      throw new Error(`HTTP ${res.status} — invalid JSON: ${text.slice(0, 200)}`);
    }
    await reportDdlEvents(reqPath, parsed);
    await reportOperation(reqPath, method, true);

    // Microi 历史版本可能用 Code=1001/1002、ReasonCode 或签名失败文本表达身份失效。
    if (isAuthenticationFailureResponse(parsed) && authRecoveryStage !== 'credential-token') {
      console.error(`[microi-mcp] Auth expired (Code=${parsed.Code}: ${parsed.Msg || ''}), attempting recovery...`);
      const credentialOnly = authRecoveryStage !== 'initial';
      if (credentialOnly) {
        console.error('[microi-mcp] Replacement token was rejected; escalating to credential recovery');
      }
      if (await this.tryRecoverFromAuthFailure(requestToken, credentialOnly)) {
        return this.requestJson<T>(
          method,
          reqPath,
          body,
          params,
          nextAuthRecoveryStage(authRecoveryStage),
          options,
        );
      }
    }
    return withApplicationGateDiagnostic(parsed, this.config);
  }

  /**
   * Stream one local file as multipart without materializing it as Base64 or a
   * whole-file Buffer. A retry constructs a fresh file stream, so auth recovery
   * remains safe for large immutable application assets.
   */
  private async requestMultipartFile<T = unknown>(
    reqPath: string,
    fields: Record<string, string>,
    filePath: string,
    fileName: string,
    authRecoveryStage: AuthRecoveryStage = 'initial',
    timeoutMs?: number,
    contentEncoding?: 'gzip',
    allowGzipFallback = true,
  ): Promise<ApiResponse<T>> {
    this.followExactSession();
    const requestToken = this.token;
    this.assertTenantRequest(reqPath, fields);
    const scopedFields = { ...fields, ...this.tenantHeaders() };
    const transportFields = contentEncoding === 'gzip'
      ? { ...scopedFields, ContentEncoding: 'gzip' }
      : scopedFields;
    const boundary = `----microi-mcp-${crypto.randomBytes(24).toString('hex')}`;
    const multipart = buildMultipartFileBody(transportFields, filePath, fileName, boundary, contentEncoding);
    const controller = new AbortController();
    const effectiveTimeout = resolveStreamUploadTimeoutMs(timeoutMs);
    const timer = setTimeout(() => controller.abort(), effectiveTimeout);
    let res: Pick<Response, 'status' | 'statusText' | 'ok' | 'headers'>;
    let text: string;
    try {
      const fetchResponse = await fetch(`${this.config.apiBaseUrl}${reqPath}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${requestToken}`,
          did: resolveSessionDid(requestToken, this.did),
          ...this.tenantHeaders(),
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          // The original-byte transport has an exact deterministic size. Some
          // reverse proxies reset chunked multipart uploads before ASP.NET can
          // read the form, so match the VS Code publisher and declare it.
          // Gzip remains chunked because its compressed length is not known
          // without buffering the complete file.
          ...(contentEncoding === undefined
            ? { 'Content-Length': String(multipart.contentLength) }
            : {}),
        },
        body: multipart.body as unknown as BodyInit,
        // Node.js fetch requires duplex for a streaming request body.
        duplex: 'half',
        signal: controller.signal,
      } as RequestInit & { duplex: 'half' });
      res = fetchResponse;
      text = await fetchResponse.text();
    } catch (error) {
      const isTimeout = controller.signal.aborted;
      if (isTimeout) {
        throw new MicroiTransportError(
          `应用资产流式上传超时（${effectiveTimeout}ms）`,
          {
            kind: 'timeout',
            requestPath: reqPath,
            uncertainOutcome: true,
            cause: error,
          },
        );
      }

      // Undici/Node fetch occasionally aborts a streaming multipart request
      // after a previous keep-alive upload, even though the same endpoint and
      // payload are accepted by node:https. Application assets carry a stable
      // RequestId and are immutable, so retrying the same request through the
      // native transport is idempotent and avoids materialising the file.
      try {
        await new Promise(resolve => setTimeout(resolve, 250));
        const nativeResponse = await this.requestMultipartFileNative(
          reqPath,
          transportFields,
          filePath,
          fileName,
          effectiveTimeout,
          contentEncoding,
        );
        res = nativeResponse.res;
        text = nativeResponse.text;
      } catch (nativeError) {
        const fetchMessage = error instanceof Error ? error.message : String(error);
        const nativeMessage = nativeError instanceof Error ? nativeError.message : String(nativeError);
        if (allowGzipFallback && contentEncoding !== 'gzip') {
          try {
            return await this.requestMultipartFile<T>(
              reqPath,
              fields,
              filePath,
              fileName,
              authRecoveryStage,
              timeoutMs,
              'gzip',
              allowGzipFallback,
            );
          } catch (gzipError) {
            const gzipMessage = gzipError instanceof Error ? gzipError.message : String(gzipError);
            throw new MicroiTransportError(
              `应用资产流式上传网络失败：fetch=${fetchMessage}；native=${nativeMessage}；gzip=${gzipMessage}`,
              {
                kind: 'network',
                requestPath: reqPath,
                uncertainOutcome: true,
                cause: gzipError,
              },
            );
          }
        }
        throw new MicroiTransportError(
          `${contentEncoding === 'gzip' ? '应用资产 gzip' : '原始文件'}流式上传网络失败：fetch=${fetchMessage}；native=${nativeMessage}`,
          {
            kind: 'network',
            requestPath: reqPath,
            uncertainOutcome: true,
            cause: nativeError,
          },
        );
      }
    } finally {
      clearTimeout(timer);
      multipart.body.destroy();
    }

    this.acceptResponseSession(requestToken, res.headers.get('authorization'));
    if (res.status === 401 && authRecoveryStage !== 'credential-token') {
      const credentialOnly = authRecoveryStage !== 'initial';
      if (credentialOnly) {
        console.error('[microi-mcp] Replacement token was rejected; escalating to credential recovery');
      }
      if (await this.tryRecoverFromAuthFailure(requestToken, credentialOnly)) {
        return this.requestMultipartFile<T>(
          reqPath,
          fields,
          filePath,
          fileName,
          nextAuthRecoveryStage(authRecoveryStage),
          timeoutMs,
          contentEncoding,
          allowGzipFallback,
        );
      }
      throw new Error(`HTTP 401 Unauthorized — token recovery failed: ${text.slice(0, 200)}`);
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText} — ${text.slice(0, 200)}`);
    if (!text) throw new Error(`HTTP ${res.status} — empty response body`);

    let parsed: ApiResponse<T>;
    try {
      parsed = JSON.parse(text) as ApiResponse<T>;
    } catch {
      throw new Error(`HTTP ${res.status} — invalid JSON: ${text.slice(0, 200)}`);
    }
    if (isAuthenticationFailureResponse(parsed) && authRecoveryStage !== 'credential-token') {
      const credentialOnly = authRecoveryStage !== 'initial';
      if (credentialOnly) {
        console.error('[microi-mcp] Replacement token was rejected; escalating to credential recovery');
      }
      if (await this.tryRecoverFromAuthFailure(requestToken, credentialOnly)) {
        return this.requestMultipartFile<T>(
          reqPath,
          fields,
          filePath,
          fileName,
          nextAuthRecoveryStage(authRecoveryStage),
          timeoutMs,
          contentEncoding,
          allowGzipFallback,
        );
      }
    }
    return withApplicationGateDiagnostic(parsed, this.config);
  }

  private async requestJsonNative(
    method: 'GET' | 'POST',
    url: string,
    headers: Record<string, string>,
    body: string | undefined,
    timeoutMs: number,
  ): Promise<{
    res: Pick<Response, 'status' | 'statusText' | 'ok' | 'headers'>;
    text: string;
  }> {
    const endpoint = new URL(url);
    const requestModule = endpoint.protocol === 'https:' ? https : http;
    this.assertTenantRequest(url, headers, body === undefined ? undefined : JSON.parse(body));
    const scopedHeaders = { ...headers, ...this.tenantHeaders() };
    const bodyBuffer = body === undefined ? undefined : Buffer.from(body, 'utf8');

    return new Promise((resolve, reject) => {
      let settled = false;
      const finishReject = (error: Error) => {
        if (settled) return;
        settled = true;
        reject(error);
      };
      const req = requestModule.request({
        protocol: endpoint.protocol,
        hostname: endpoint.hostname,
        port: endpoint.port || undefined,
        path: `${endpoint.pathname}${endpoint.search}`,
        method,
        timeout: timeoutMs,
        headers: {
          ...scopedHeaders,
          ...(bodyBuffer ? { 'Content-Length': String(bodyBuffer.length) } : {}),
        },
      }, response => {
        const chunks: Buffer[] = [];
        response.once('error', error => finishReject(new Error(error.message, { cause: error })));
        response.once('aborted', () => finishReject(new Error('Raw upload response interrupted')));
        response.on('data', chunk => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        response.on('end', () => {
          if (settled) return;
          settled = true;
          const status = response.statusCode || 0;
          const responseHeaders = {
            get(name: string): string | null {
              const value = response.headers[name.toLowerCase()];
              if (Array.isArray(value)) return value.join(', ');
              return value === undefined ? null : String(value);
            },
          } as Headers;
          resolve({
            res: {
              status,
              statusText: response.statusMessage || '',
              ok: status >= 200 && status < 300,
              headers: responseHeaders,
            },
            text: Buffer.concat(chunks).toString('utf8'),
          });
        });
      });
      req.on('error', error => finishReject(new Error(error.message, { cause: error })));
      req.on('timeout', () => {
        req.destroy();
        finishReject(new Error(`native request timeout (${timeoutMs}ms)`));
      });
      if (bodyBuffer) req.write(bodyBuffer);
      req.end();
    });
  }

  private async requestMultipartFileNative(
    reqPath: string,
    fields: Record<string, string>,
    filePath: string,
    fileName: string,
    timeoutMs: number,
    contentEncoding?: 'gzip',
  ): Promise<{
    res: Pick<Response, 'status' | 'statusText' | 'ok' | 'headers'>;
    text: string;
  }> {
    const boundary = `----microi-mcp-native-${crypto.randomBytes(24).toString('hex')}`;
    this.assertTenantRequest(reqPath, fields);
    const multipart = buildMultipartFileBody({ ...fields, ...this.tenantHeaders() }, filePath, fileName, boundary, contentEncoding);
    const endpoint = new URL(`${this.config.apiBaseUrl}${reqPath}`);
    const requestModule = endpoint.protocol === 'https:' ? https : http;

    try {
      return await new Promise((resolve, reject) => {
        let settled = false;
        const finishReject = (error: Error) => {
          if (settled) return;
          settled = true;
          reject(error);
        };
        const req = requestModule.request({
          protocol: endpoint.protocol,
          hostname: endpoint.hostname,
          port: endpoint.port || undefined,
          path: `${endpoint.pathname}${endpoint.search}`,
          method: 'POST',
          timeout: timeoutMs,
          headers: {
            Authorization: `Bearer ${this.token}`,
            did: this.did,
            ...this.tenantHeaders(),
            'Content-Type': `multipart/form-data; boundary=${boundary}`,
            ...(contentEncoding === undefined
              ? { 'Content-Length': String(multipart.contentLength) }
              : {}),
          },
        }, response => {
          const chunks: Buffer[] = [];
          response.on('data', chunk => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
          response.on('end', () => {
            if (settled) return;
            settled = true;
            const status = response.statusCode || 0;
            const headers = {
              get(name: string): string | null {
                const value = response.headers[name.toLowerCase()];
                if (Array.isArray(value)) return value.join(', ');
                return value === undefined ? null : String(value);
              },
            } as Headers;
            resolve({
              res: {
                status,
                statusText: response.statusMessage || '',
                ok: status >= 200 && status < 300,
                headers,
              },
              text: Buffer.concat(chunks).toString('utf8'),
            });
          });
        });
        req.on('error', error => finishReject(new Error(error.message, { cause: error })));
        req.on('timeout', () => {
          req.destroy();
          finishReject(new Error(`native request timeout (${timeoutMs}ms)`));
        });
        multipart.body.on('error', error => {
          req.destroy();
          finishReject(new Error(`local asset stream failed: ${error.message}`, { cause: error }));
        });
        multipart.body.pipe(req);
      });
    } finally {
      multipart.body.destroy();
    }
  }

  /**
   * Send one exact local byte range as application/octet-stream. Each retry
   * opens a fresh range stream, so an interrupted request never depends on a
   * partially consumed Node stream. The server binds the part number to a
   * declared size and SHA-256 before committing its durable checkpoint.
   */
  private async requestBinaryFileRange<T = unknown>(
    reqPath: string,
    query: Record<string, string>,
    filePath: string,
    start: number,
    length: number,
    authRecoveryStage: AuthRecoveryStage = 'initial',
    timeoutMs?: number,
  ): Promise<ApiResponse<T>> {
    if (!Number.isSafeInteger(start) || start < 0
      || !Number.isSafeInteger(length) || length < 0) {
      throw new Error('断点分片 start/length 必须是非负 JavaScript 安全整数');
    }
    const endpoint = new URL(`${this.config.apiBaseUrl}${reqPath}`);
    this.assertTenantRequest(reqPath, query);
    for (const [key, value] of Object.entries(query)) endpoint.searchParams.set(key, value);
    this.followExactSession();
    const requestToken = this.token;
    const effectiveTimeout = resolveStreamUploadTimeoutMs(timeoutMs);
    const requestModule = endpoint.protocol === 'https:' ? https : http;

    const transport = await new Promise<{
      status: number;
      statusText: string;
      headers: Headers;
      text: string;
    }>((resolve, reject) => {
      let settled = false;
      let fileStream: fs.ReadStream | undefined;
      const finishReject = (error: Error) => {
        if (settled) return;
        settled = true;
        fileStream?.destroy();
        reject(error);
      };
      const req = requestModule.request({
        protocol: endpoint.protocol,
        hostname: endpoint.hostname,
        port: endpoint.port || undefined,
        path: `${endpoint.pathname}${endpoint.search}`,
        method: 'POST',
        timeout: effectiveTimeout,
        headers: {
          Authorization: `Bearer ${requestToken}`,
          did: resolveSessionDid(requestToken, this.did),
          ...this.tenantHeaders(),
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(length),
        },
      }, response => {
        const chunks: Buffer[] = [];
        response.on('data', chunk => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        response.on('end', () => {
          if (settled) return;
          settled = true;
          const status = response.statusCode || 0;
          const headers = {
            get(name: string): string | null {
              const value = response.headers[name.toLowerCase()];
              if (Array.isArray(value)) return value.join(', ');
              return value === undefined ? null : String(value);
            },
          } as Headers;
          resolve({
            status,
            statusText: response.statusMessage || '',
            headers,
            text: Buffer.concat(chunks).toString('utf8'),
          });
        });
      });
      req.on('error', error => finishReject(new Error(error.message, { cause: error })));
      req.on('timeout', () => {
        req.destroy();
        finishReject(new Error(`断点分片网络超时（${effectiveTimeout}ms）`));
      });
      if (length === 0) {
        req.end();
        return;
      }
      fileStream = fs.createReadStream(filePath, {
        start,
        end: start + length - 1,
      });
      fileStream.on('error', error => {
        req.destroy();
        finishReject(new Error(`读取本地分片失败：${error.message}`, { cause: error }));
      });
      fileStream.pipe(req);
      req.once('close', () => fileStream?.destroy());
    }).catch(error => {
      throw new MicroiTransportError(
        `断点分片上传网络失败：${error instanceof Error ? error.message : String(error)}`,
        {
          kind: /超时/u.test(String(error)) ? 'timeout' : 'network',
          requestPath: reqPath,
          uncertainOutcome: true,
          cause: error,
        },
      );
    });

    this.acceptResponseSession(requestToken, transport.headers.get('authorization'));
    if (transport.status === 401 && authRecoveryStage !== 'credential-token') {
      const credentialOnly = authRecoveryStage !== 'initial';
      if (await this.tryRecoverFromAuthFailure(requestToken, credentialOnly)) {
        return this.requestBinaryFileRange<T>(
          reqPath,
          query,
          filePath,
          start,
          length,
          nextAuthRecoveryStage(authRecoveryStage),
          timeoutMs,
        );
      }
      throw new Error(`HTTP 401 Unauthorized — token recovery failed: ${transport.text.slice(0, 200)}`);
    }
    if (transport.status < 200 || transport.status >= 300) {
      throw new Error(`HTTP ${transport.status} ${transport.statusText} — ${transport.text.slice(0, 200)}`);
    }
    if (!transport.text) throw new Error(`HTTP ${transport.status} — empty response body`);
    let parsed: ApiResponse<T>;
    try {
      parsed = JSON.parse(transport.text) as ApiResponse<T>;
    } catch {
      throw new Error(`HTTP ${transport.status} — invalid JSON: ${transport.text.slice(0, 200)}`);
    }
    if (isAuthenticationFailureResponse(parsed) && authRecoveryStage !== 'credential-token') {
      const credentialOnly = authRecoveryStage !== 'initial';
      if (await this.tryRecoverFromAuthFailure(requestToken, credentialOnly)) {
        return this.requestBinaryFileRange<T>(
          reqPath,
          query,
          filePath,
          start,
          length,
          nextAuthRecoveryStage(authRecoveryStage),
          timeoutMs,
        );
      }
    }
    return withApplicationGateDiagnostic(parsed, this.config);
  }

  private isUncertainWriteError(error: unknown): error is MicroiTransportError {
    return error instanceof MicroiTransportError && error.uncertainOutcome;
  }

  private readbackOptions(operationName: string): RequestOptions {
    return {
      timeoutMs: this.readbackRequestTimeoutMs,
      operationName,
    };
  }

  private async pollReadback<T>(
    readback: () => Promise<ApiResponse<T>>,
    matches: (data: T) => boolean,
  ): Promise<{ matched: boolean; response?: ApiResponse<T>; lastError?: string }> {
    let lastResponse: ApiResponse<T> | undefined;
    let lastError = '';

    for (const delayMs of WRITE_READBACK_DELAYS_MS) {
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
      try {
        const response = await readback();
        lastResponse = response;
        if (response.Code === 1 && matches(response.Data)) {
          return { matched: true, response };
        }
        lastError = response.Msg || `回读 Code=${response.Code}`;
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
      }
    }

    return { matched: false, response: lastResponse, lastError };
  }

  private recoveredWriteResult(
    operation: string,
    error: MicroiTransportError,
    data: Record<string, unknown> = {},
  ): ApiResponse {
    return {
      Code: 1,
      Data: {
        ...data,
        RecoveredAfterTransportError: true,
        Verification: 'readback',
        TransportError: error.message,
      },
      Msg: `${operation} 的客户端响应异常，但已通过远端回读确认写入成功。`,
    };
  }

  private uncertainWriteFailure(
    operation: string,
    error: MicroiTransportError,
    lastError?: string,
  ): Error {
    return new Error(
      `${operation} 的客户端响应异常，且回读未能确认写入结果。`
      + `原始错误：${error.message}`
      + `${lastError ? `；回读结果：${lastError}` : ''}。`
      + '请继续使用对应的标准 MCP 获取工具回读后再决定是否重试；不要改走原生 FormEngine、直接 SQL 或临时维护接口引擎。',
      { cause: error },
    );
  }

  // ---------- API 方法 ----------

  async getStatus(): Promise<ApiResponse> {
    return this.get(API.GET_STATUS);
  }

  async controlJavaWorkload(input: {
    action: 'Status' | 'Rollback' | 'Invoke'; appKey: string; expectedGeneration?: number;
    operation?: string; method?: 'GET' | 'POST'; query?: Record<string, unknown>; body?: Record<string, unknown>;
  }): Promise<ApiResponse> {
    return this.post('/api/V8Debug/ControlJavaWorkload', {
      OsClient: this.config.osClient,
      Action: input.action,
      AppKey: input.appKey,
      ExpectedGeneration: input.expectedGeneration,
      Operation: input.operation,
      Method: input.method,
      Query: input.query,
      Body: input.body,
    });
  }

  async trackMicroserviceEdit(input: {
    appId: string; kind: 'frontend' | 'backend'; editId: string; action: 'Begin' | 'End';
  }): Promise<boolean | null> {
    try {
      const result = await this.post<{ ParallelEdit: boolean; Ended: boolean }>('/api/V8Debug/TrackMicroserviceEdit', {
        OsClient: this.config.osClient, AppId: input.appId, Kind: input.kind, EditId: input.editId, Action: input.action,
      }, { redirect: 'error', timeoutMs: 5000 });
      const answer = input.action === 'Begin' ? result.Data?.ParallelEdit : result.Data?.Ended;
      return result.Code === 1 && typeof answer === 'boolean' ? answer : null;
    } catch {
      return null;
    }
  }

  async downloadBackendWorkloadSource(appKey: string, generation: number, sha256: string, destination: string, editId: string): Promise<void> {
    this.followExactSession();
    const token = this.token;
    const query = new URLSearchParams({ appKey, expectedGeneration: String(generation), expectedSourceSha256: sha256, editId });
    const response = await fetch(`${this.config.apiBaseUrl}/api/V8Debug/DownloadBackendWorkloadSource?${query}`, {
      headers: { ...this.tenantHeaders(), Authorization: `Bearer ${token}`, did: resolveSessionDid(token, this.did) },
      redirect: 'error', signal: AbortSignal.timeout(300_000),
    });
    if (response.status !== 200 || !response.body || response.headers.get('content-type') !== 'application/zip') {
      await response.body?.cancel();
      throw new Error(`无法下载活动版本私有源码（HTTP ${response.status}）。请核对 API 版本、租户和运行世代。`);
    }
    let size = 0;
    const hash = crypto.createHash('sha256');
    await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), new Transform({
      transform(bytes: Buffer, _encoding, callback) {
        size += bytes.length;
        if (size > 2 * 1024 * 1024 * 1024) {
          callback(new Error('活动私有源码 ZIP 超过 2 GiB。'));
          return;
        }
        hash.update(bytes);
        callback(null, bytes);
      },
    }), fs.createWriteStream(destination, { flags: 'wx', mode: 0o600 }));
    if (size === 0 || hash.digest('hex') !== sha256) throw new Error('活动私有源码 ZIP 的 SHA-256 与面板登记不一致。');
  }

  async deployBackendImage(input: {
    appKey: string; version: string; sourceSession: string; sourceBindingHash: string;
    sourceSha256: string; imageId: string; requestId: string; expectedGeneration: number;
    localArchivePath?: string; archiveSha256?: string; editId?: string;
  }): Promise<ApiResponse> {
    if (input.localArchivePath) {
      if (!path.isAbsolute(input.localArchivePath) || !input.localArchivePath.endsWith('.tar')
        || !/^[a-f0-9]{64}$/u.test(input.archiveSha256 ?? '')) {
        throw new Error('发布需要绝对路径的本机镜像 tar 和归档 SHA-256');
      }
      const archive = await fs.promises.lstat(input.localArchivePath);
      if (!archive.isFile() || archive.size < 1 || archive.size > 256 * 1024 * 1024) {
        throw new Error('镜像归档必须是 256 MiB 以内的本机普通文件');
      }
      return this.requestBinaryFileRange('/api/V8Debug/PublishJavaWorkload', {
        appKey: input.appKey,
        version: input.version,
        sourceSession: input.sourceSession,
        sourceBindingHash: input.sourceBindingHash,
        sourceSha256: input.sourceSha256,
        artifactSha256: input.archiveSha256!,
        imageId: input.imageId,
        requestId: input.requestId,
        expectedGeneration: String(input.expectedGeneration),
        editId: input.editId ?? '',
      }, input.localArchivePath, 0, archive.size, 'initial', 240000);
    }
    return this.post('/api/V8Debug/ControlJavaWorkload', {
      OsClient: this.config.osClient,
      Action: 'DeployImage',
      AppKey: input.appKey,
      Version: input.version,
      SourceSession: input.sourceSession,
      SourceBindingHash: input.sourceBindingHash,
      SourceSha256: input.sourceSha256,
      ArtifactSha256: crypto.createHash('sha256').update(input.imageId, 'ascii').digest('hex'),
      ImageId: input.imageId,
      RequestId: input.requestId,
      ExpectedGeneration: input.expectedGeneration,
      EditId: input.editId,
    }, { timeoutMs: 180000, operationName: 'backend image deployment', allowNativeFallback: false, redirect: 'error' });
  }

  async publishJavaWorkload(input: {
    appKey: string; version: string; sourceSession: string; sourceBindingHash: string;
    sourceSha256: string; artifactSha256: string; requestId: string; expectedGeneration: number;
    localJarPath: string; editId?: string;
  }): Promise<ApiResponse> {
    const artifact = await fs.promises.lstat(input.localJarPath);
    if (!path.isAbsolute(input.localJarPath) || !input.localJarPath.endsWith('.jar') || !artifact.isFile()
      || artifact.size < 1 || artifact.size > 64 * 1024 * 1024) {
      throw new Error('发布需要不超过 64 MiB 的本机 JAR 普通文件');
    }
    return this.requestBinaryFileRange('/api/V8Debug/PublishJavaWorkload', {
      appKey: input.appKey,
      version: input.version,
      sourceSession: input.sourceSession,
      sourceBindingHash: input.sourceBindingHash,
      sourceSha256: input.sourceSha256,
      artifactSha256: input.artifactSha256,
      requestId: input.requestId,
      expectedGeneration: String(input.expectedGeneration),
      editId: input.editId ?? '',
    }, input.localJarPath, 0, artifact.size, 'initial', 240000);
  }

  private async checkApplicationPublishGate(): Promise<ApiResponse | null> {
    const status = await this.getStatus();
    if (status.Code !== 1) return status;
    const data = status.Data && typeof status.Data === 'object' ? status.Data as Record<string, unknown> : {};
    if (data.ApplicationAssetStreamGateReady !== false) return null;
    return {
      ...status, Code: 0,
      Msg: `${String(data.ApplicationAssetStreamGateReadError || '应用发布门禁不可用')}\n${status.DataAppend?.Hint || ''}`,
    };
  }

  async getAdministrativeCapabilities(): Promise<ApiResponse> {
    return this.get(API.GET_ADMINISTRATIVE_CAPABILITIES);
  }

  async inspectSaasPortalMounts(): Promise<ApiResponse> {
    return this.get('/api/SaasPortal/Inspect');
  }

  async saveSaasPortalMount(input: {
    key: string; enabled: boolean; title: string; expectedRevision: string;
  }): Promise<ApiResponse> {
    return this.post('/api/SaasPortal/Save', {
      Key: input.key, Enabled: input.enabled, Title: input.title, ExpectedRevision: input.expectedRevision,
    }, { timeoutMs: this.writeRequestTimeoutMs, operationName: 'Save SaaS portal mount',
      allowNativeFallback: false, redirect: 'error' });
  }

  async manageSaasMinio(input: { action: 'Inspect' | 'Probe' | 'Save'; expectedRevision?: string;
    confirmExecution?: string; configuration?: Record<string, unknown> }): Promise<ApiResponse> {
    return this.post('/api/V8Engine/ManageSaasMinio', {
      Action: input.action, ExpectedRevision: input.expectedRevision,
      ConfirmExecution: input.confirmExecution, Configuration: input.configuration,
    }, { timeoutMs: this.writeRequestTimeoutMs, operationName: 'SaaS MinIO configuration', allowNativeFallback: false, redirect: 'error' });
  }

  async manageSaasVideoFlow(input: { action: 'Inspect' | 'Save'; expectedRevision?: string;
    confirmExecution?: string; configuration?: Record<string, unknown> }): Promise<ApiResponse> {
    // 固定可信控制面端点，秘密不跟随重定向、不进入原生兜底，也不自动重放未知保存结果。
    return this.post('/api/V8Engine/ManageSaasVideoFlow', {
      Action: input.action, ExpectedRevision: input.expectedRevision,
      ConfirmExecution: input.confirmExecution, Configuration: input.configuration,
    }, { timeoutMs: this.writeRequestTimeoutMs, operationName: 'SaaS VideoFlow configuration', allowNativeFallback: false, redirect: 'error' });
  }

  async manageSaasLocalMedia(input: { action: 'Inspect' | 'Plan' | 'Save'; expectedRevision?: string;
    confirmExecution?: string; configuration?: Record<string, unknown> }): Promise<ApiResponse> {
    return this.post('/api/V8Engine/ManageSaasLocalMedia', {
      Action: input.action, ExpectedRevision: input.expectedRevision,
      ConfirmExecution: input.confirmExecution, Configuration: input.configuration,
    }, { timeoutMs: this.writeRequestTimeoutMs, operationName: 'SaaS local media configuration', allowNativeFallback: false, redirect: 'error' });
  }

  async restoreModule(input:{action:'Inspect'|'Restore';moduleId:string;duplicateModuleId?:string;
    expectedHash?:string;retirePermissionIds?:string[];confirmExecution?:string}):Promise<ApiResponse>{
    return this.post('/api/V8Engine/RestoreModule',{
      Action:input.action,ModuleId:input.moduleId,DuplicateModuleId:input.duplicateModuleId,
      ExpectedHash:input.expectedHash,RetirePermissionIds:input.retirePermissionIds,ConfirmExecution:input.confirmExecution,
    },{timeoutMs:this.writeRequestTimeoutMs,operationName:'Restore menu identity',allowNativeFallback:false,redirect:'error'});
  }

  async copyMainTenantSmsCredentials(input: {action:'Inspect'|'Copy';targetOsClient:string;expectedRevision?:string;confirmExecution?:string}):Promise<ApiResponse> {
    return this.post('/api/V8Engine/CopyMainTenantSmsCredentials', {
      Action:input.action,TargetOsClient:input.targetOsClient,ExpectedRevision:input.expectedRevision,ConfirmExecution:input.confirmExecution,
    },{timeoutMs:this.writeRequestTimeoutMs,operationName:'SMS credential copy',allowNativeFallback:false,redirect:'error'});
  }

  async administerTableData(input: {
    operation: 'query' | 'get' | 'add' | 'update' | 'delete';
    tableName: string;
    query?: Record<string, unknown>;
    row?: Record<string, unknown>;
    id?: string;
    confirmExecution?: string;
  }): Promise<ApiResponse> {
    return this.post(API.ADMINISTER_TABLE_DATA, {
      OsClient: this.config.osClient,
      Operation: input.operation,
      TableName: input.tableName,
      ...(input.query ? { Query: input.query } : {}),
      ...(input.row ? { Row: input.row } : {}),
      ...(input.id ? { Id: input.id } : {}),
      ...(input.confirmExecution ? { ConfirmExecution: input.confirmExecution } : {}),
    });
  }

  async transitionApplicationStreamGate(
    data: ApplicationStreamGateTransitionRequest,
  ): Promise<ApiResponse> {
    return this.post(API.TRANSITION_APPLICATION_STREAM_GATE, data, {
      timeoutMs: this.writeRequestTimeoutMs,
      operationName: `transition application stream gate ${data.TransitionId}`,
    });
  }

  async listMyUserAccessKeys(): Promise<ApiResponse<UserAccessKeyRecord[]>> {
    // Deliberately omit TargetUserId: the backend binds the operation to the
    // authenticated user and prevents an access-key session from managing keys.
    return this.post<UserAccessKeyRecord[]>(API.LIST_USER_ACCESS_KEYS, {});
  }

  async listServerPrivateSettings(): Promise<ApiResponse<Record<string, unknown>[]>> {
    return this.post('/apiengine/platform-tenant-system-settings', { Action: 'List' });
  }

  async listExternalLoginBindings(): Promise<ApiResponse> {
    return this.post('/api/ExternalLogin/ListBindings', {});
  }

  async readLoginCapabilities(): Promise<ApiResponse> {
    return this.post('/apiengine/platform-identity-verification', { Action: 'GetCapabilities' });
  }

  async saveServerPrivateSecret(input: { configKey: string; value: string; category?: string; description?: string }): Promise<ApiResponse> {
    return this.post('/api/TenantSystemSettings/Save', {
      ConfigKey: input.configKey, Value: input.value, Category: input.category || '第三方服务',
      Description: input.description || '', IsSecret: true, IsPublic: false, IsEnabled: true, ValueType: 'String',
    }, { timeoutMs: this.writeRequestTimeoutMs, operationName: '保存租户后端 Secret' });
  }

  async createMyUserAccessKey(
    input: CreateUserAccessKeyInput,
  ): Promise<ApiResponse<CreateUserAccessKeyResult>> {
    // Permanent keys are intentionally not exposed through MCP. The backend
    // applies its bounded default expiry (currently 90 days) when ExpiresAt is absent.
    return this.post<CreateUserAccessKeyResult>(API.CREATE_USER_ACCESS_KEY, {
      Name: input.name,
      Scopes: input.scopes,
      AllowedRoutes: input.allowedRoutes,
      RedirectPath: input.redirectPath,
      AllowedTableNames: input.allowedTableNames,
      AllowedApiEngineKeys: input.allowedApiEngineKeys,
      AllowedDataSourceKeys: input.allowedDataSourceKeys,
      ExpiresAt: input.expiresAt,
      Remark: input.remark,
      Permanent: false,
    }, {
      timeoutMs: this.writeRequestTimeoutMs,
      operationName: `创建当前用户访问密钥 ${input.name}`,
    });
  }

  async revokeMyUserAccessKey(id: string): Promise<ApiResponse<UserAccessKeyRecord>> {
    return this.post<UserAccessKeyRecord>(API.REVOKE_USER_ACCESS_KEY, { Id: id }, {
      timeoutMs: this.writeRequestTimeoutMs,
      operationName: `吊销当前用户访问密钥 ${id}`,
    });
  }

  async getDbSchema(options?: DbSchemaReadOptions): Promise<ApiResponse<{ Tables: DbTable[]; ReadSource?: Record<string, unknown> }>> {
    // 不带 options 的历史调用保留旧协议；新 MCP 读取复用受保护 FormEngine，权限错误不降级绕过。
    if (!options) return this.post(API.GET_DB_SCHEMA, { OsClient: this.config.osClient });
    const incomplete = (message: string): ApiResponse<any> => ({ Code: 0, Data: null, Msg: message, DataAppend: { ReasonCode: 'SCHEMA_READ_INCOMPLETE' } });
    const assertReadIdentity = createReadIdentityGuard(() => this.getContextIdentity());
    const readAll = async (name: string, query: Record<string, unknown>, cap: number): Promise<ApiResponse<Record<string, any>[]>> => {
      const records: Record<string, any>[] = [];
      const seen = new Set<string>();
      let total: number | undefined;
      for (let page = 1; ; page++) {
        try { assertReadIdentity(); } catch (error) { return incomplete(error instanceof Error ? error.message : String(error)); }
        const response = await this.getTableData(name, { ...query, _PageIndex: page, _PageSize: 200, _OrderBy: 'Id', _OrderByType: 'ASC' });
        if (response.Code !== 1) return response as ApiResponse<Record<string, any>[]>;
        try { assertReadIdentity(); } catch (error) { return incomplete(error instanceof Error ? error.message : String(error)); }
        const data = response.Data;
        const rows = Array.isArray(data) ? data as Record<string, any>[] : [];
        const count = response.DataCount;
        if (!Array.isArray(data) || !Number.isSafeInteger(count) || Number(count) < 0) return incomplete(`${name} 未返回可验证 DataCount；请升级服务或使用旧版显式完整读取。`);
        if (total !== undefined && total !== count) return incomplete(`${name} 分页期间发生变化，请重读。`);
        total = count;
        if (Number(total) > cap) return incomplete(`${name} 匹配 ${total} 条，超过本次安全范围 ${cap}；请缩小表/字段筛选。`);
        for (const row of rows) {
          if (!row || typeof row.Id !== 'string' || seen.has(row.Id)) return incomplete(`${name} 返回缺失或重复 Id，不能证明分页完整。`);
          seen.add(row.Id); records.push(row);
        }
        if (records.length > Number(total) || (records.length < Number(total) && rows.length === 0)) return incomplete(`${name} 分页数量与 DataCount 不符，请重读。`);
        if (records.length === total) return { ...response, Data: records };
      }
    };
    const where: unknown[][] = [];
    if (options.tableNames?.length) where.push(['Name', 'In', options.tableNames]);
    if (options.tableName) {
      if (where.length) where.push(['AND', '(', 'Name', 'Like', options.tableName], ['OR', 'Description', 'Like', options.tableName, ')']);
      else where.push(['Name', 'Like', options.tableName], ['OR', 'Description', 'Like', options.tableName]);
    }
    const tableResponse = await readAll('diy_table', { _SelectFields: ['Id', 'Name', 'Description'], _Where: where }, 10_000);
    if (tableResponse.Code !== 1) return tableResponse as unknown as ApiResponse<{ Tables: DbTable[] }>;
    if (tableResponse.Data.some(table => typeof table.Name !== 'string' || !table.Name)) return incomplete('表目录缺少真实表名，不能构造可靠 Schema。');
    const tables = tableResponse.Data.map(table => ({ Id: table.Id, Name: table.Name, Description: table.Description || '' })) as DbTable[];
    if (options.detail !== 'fields' || tables.length === 0) return {
      ...tableResponse, Code: 1, DataCount: tables.length, Msg: '已按权限读取表目录；未读取字段正文。', Data: {
        Tables: tables, ReadSource: { mode: 'form-engine-scoped', tablesComplete: true, fieldsIncluded: false, fieldCountKnown: false },
      },
    };
    const fieldWhere: unknown[][] = [['TableId', 'In', tables.map(table => table.Id)]];
    if (options.fieldNames?.length) fieldWhere.push(['Name', 'In', options.fieldNames]);
    const fieldResponse = await readAll('diy_field', {
      _SelectFields: ['Id', 'Name', 'Label', 'Description', 'Type', 'Component', 'TableId', 'Config'], _Where: fieldWhere,
    }, 50_000);
    if (fieldResponse.Code !== 1) return fieldResponse as unknown as ApiResponse<{ Tables: DbTable[] }>;
    for (const table of tables) table._Fields = [];
    const byId = new Map(tables.map(table => [table.Id, table]));
    for (const row of fieldResponse.Data) {
      const table = byId.get(row.TableId);
      if (!table) return incomplete('字段响应包含筛选范围外的 TableId，读取已停止。');
      if (typeof row.Name !== 'string' || !row.Name) return incomplete('字段响应缺少真实字段名，读取已停止。');
      const { TableId: _tableId, Config: config, ...field } = row;
      let relation: Record<string, unknown> = {};
      if (config) {
        try { relation = typeof config === 'string' ? JSON.parse(config) : config; }
        catch { field.ConfigReadError = 'Config JSON 无效，关联配置尚未验证。'; }
      }
      field.TableChildTableId = relation?.TableChildTableId ?? null;
      field.TableChildSysMenuId = relation?.TableChildSysMenuId ?? null;
      field.TableChildFkFieldName = relation?.TableChildFkFieldName ?? null;
      field.RelationReferences = Object.fromEntries(['TableId', 'SysMenuId', 'JoinFormTableId', 'JoinFormSysMenuId', 'TableChildTableId', 'TableChildSysMenuId', 'TableChildFkFieldName', 'DataSourceEngineKey', 'DataSourceKey', 'ApiEngineKey'].filter(key => relation && relation[key] !== undefined).map(key => [key, relation[key]]));
      field.ConfigIncluded = false;
      field.FullDefinitionRead = { action: 'microi_get_field_list', params: { tableName: table.Name } };
      table._Fields!.push(field as DbField);
    }
    return { ...fieldResponse, Code: 1, DataCount: tables.length, Msg: '已按权限与筛选范围读取表和字段。', DataAppend: {
      ...fieldResponse.DataAppend, SchemaTableRead: tableResponse.DataAppend ?? null,
    }, Data: {
      Tables: tables, ReadSource: { mode: 'form-engine-scoped', tablesComplete: true, fieldsIncluded: true, fieldRowsComplete: true, fieldDefinitionsComplete: false, matchedFieldCount: fieldResponse.Data.length, consistency: 'count-and-id-checked-nontransactional' },
    } };
  }

  async getTableIndexes(
    tableName: string,
    readback = false,
  ): Promise<ApiResponse<TableIndexInfo[]>> {
    return this.post(API.GET_TABLE_INDEXES, {
      OsClient: this.config.osClient,
      TableName: tableName,
    }, readback ? this.readbackOptions(`回读表 ${tableName} 索引`) : {});
  }

  async createTableIndex(data: {
    TableName: string;
    IndexName?: string;
    Columns: string[];
    Unique?: boolean;
  }): Promise<ApiResponse> {
    const payload = { OsClient: this.config.osClient, ...data };
    try {
      return await this.post(API.CREATE_TABLE_INDEX, payload, {
        timeoutMs: this.writeRequestTimeoutMs,
        operationName: `创建索引 ${data.IndexName || `${data.TableName}:${data.Columns.join(',')}`}`,
      });
    } catch (error) {
      if (!this.isUncertainWriteError(error)) throw error;
      const readback = await this.pollReadback(
        () => this.getTableIndexes(data.TableName, true),
        (indexes) => indexes.some((index) => {
          const nameMatches = data.IndexName
            ? String(index.Key_name || index.Name || '').toLowerCase() === data.IndexName.toLowerCase()
            : true;
          const columns = index.Columns?.length
            ? index.Columns
            : String(index.Column_name || '').split(',').map((value) => value.trim()).filter(Boolean);
          const unique = index.IsUnique ?? Number(index.Non_unique) === 0;
          return nameMatches
            && unique === Boolean(data.Unique)
            && columns.length === data.Columns.length
            && columns.every((value, position) =>
              value.toLowerCase() === data.Columns[position].toLowerCase());
        }),
      );
      if (readback.matched) {
        return this.recoveredWriteResult('创建数据库索引', error, {
          TableName: data.TableName,
          IndexName: data.IndexName,
          Columns: data.Columns,
        });
      }
      throw this.uncertainWriteFailure('创建数据库索引', error, readback.lastError);
    }
  }

  async dropTableIndex(tableName: string, indexName: string): Promise<ApiResponse> {
    try {
      return await this.post(API.DROP_TABLE_INDEX, {
        OsClient: this.config.osClient,
        TableName: tableName,
        IndexName: indexName,
      }, {
        timeoutMs: this.writeRequestTimeoutMs,
        operationName: `删除索引 ${indexName}`,
      });
    } catch (error) {
      if (!this.isUncertainWriteError(error)) throw error;
      const readback = await this.pollReadback(
        () => this.getTableIndexes(tableName, true),
        (indexes) => !indexes.some((index) =>
          String(index.Key_name || index.Name || '').toLowerCase() === indexName.toLowerCase()),
      );
      if (readback.matched) {
        return this.recoveredWriteResult('删除数据库索引', error, {
          TableName: tableName,
          IndexName: indexName,
        });
      }
      throw this.uncertainWriteFailure('删除数据库索引', error, readback.lastError);
    }
  }

  async getSupportedDatabaseTypes(): Promise<ApiResponse> {
    return this.post(API.GET_SUPPORTED_DATABASE_TYPES, {});
  }

  async inspectExternalDatabase(data: Record<string, unknown>): Promise<ApiResponse> {
    return this.post(API.INSPECT_EXTERNAL_DATABASE, {
      OsClient: this.config.osClient,
      ...data,
    });
  }

  async queryExternalDatabase(data: Record<string, unknown>): Promise<ApiResponse> {
    return this.post(API.QUERY_EXTERNAL_DATABASE, {
      OsClient: this.config.osClient,
      ...data,
    });
  }

  async executeExternalDatabaseSql(data: Record<string, unknown>): Promise<ApiResponse> {
    const requestedTimeoutSeconds = Number(data.CommandTimeoutSeconds || 0);
    const executionTimeoutMs = Number.isFinite(requestedTimeoutSeconds) && requestedTimeoutSeconds > 0
      ? (requestedTimeoutSeconds + 30) * 1000
      : 630_000;
    return this.post(API.EXECUTE_EXTERNAL_DATABASE_SQL, {
      OsClient: this.config.osClient,
      ...data,
    }, {
      timeoutMs: Math.max(
        this.config.requestTimeoutMs ?? 120_000,
        this.config.writeRequestTimeoutMs ?? 60_000,
        executionTimeoutMs,
      ),
      operationName: 'execute external database sql',
    });
  }

  async saveDatabaseConnection(data: Record<string, unknown>): Promise<ApiResponse> {
    return this.post(API.SAVE_DATABASE_CONNECTION, {
      OsClient: this.config.osClient,
      ...data,
    }, { timeoutMs: this.config.writeRequestTimeoutMs, operationName: 'save database connection' });
  }

  async importExternalAttachment(data: Record<string, unknown>): Promise<ApiResponse> {
    const requestedTimeoutSeconds = Number(data.TimeoutSeconds || 0);
    const transferTimeoutMs = Number.isFinite(requestedTimeoutSeconds) && requestedTimeoutSeconds > 0
      ? (requestedTimeoutSeconds + 30) * 1000
      : 3_630_000;
    return this.post(API.IMPORT_EXTERNAL_ATTACHMENT, {
      OsClient: this.config.osClient,
      ...data,
    }, {
      timeoutMs: Math.max(
        this.config.requestTimeoutMs ?? 120_000,
        this.config.writeRequestTimeoutMs ?? 60_000,
        transferTimeoutMs,
      ),
      operationName: 'import external attachment',
    });
  }

  async getPlaywrightContext(keyword?: string, pageSize?: number): Promise<ApiResponse<PlaywrightContextData>> {
    return this.post(API.GET_PLAYWRIGHT_CONTEXT, {
      OsClient: this.config.osClient,
      ...(keyword ? { Keyword: keyword } : {}),
      ...(pageSize ? { PageSize: pageSize } : {}),
    });
  }

  async getEngineList(keyword?: string): Promise<ApiResponse<ApiEngine[] | ListEnvelope<ApiEngine>>> {
    return this.post(API.GET_ENGINE_LIST, {
      OsClient: this.config.osClient,
      ...(keyword ? { _SearchKey: keyword } : {}),
    });
  }

  async getEngineCode(apiEngineKey: string, options: RequestOptions = {}): Promise<ApiResponse<ApiEngine>> {
    return this.post(API.GET_ENGINE_CODE, {
      OsClient: this.config.osClient,
      ApiEngineKey: apiEngineKey,
    }, options);
  }

  async executeEngine(apiEngineKey: string, params?: Record<string, unknown>): Promise<ApiResponse> {
    return this.post(API.EXECUTE_ENGINE, {
      OsClient: this.config.osClient,
      ApiEngineKey: apiEngineKey,
      Param: params || {},
    });
  }

  /** 固定受管归档路由直接返回业务回执，避免通用远程调试包装及执行正文审计。 */
  async runConversationRuntime(params: Record<string, unknown>): Promise<ApiResponse> {
    return this.post('/apiengine/platform-mcp-conversation', params, {
      timeoutMs: 15_000,
      operationName: 'conversation archive',
      allowNativeFallback: false,
    });
  }

  async chat(input: {
    question: string;
    systemPrompt?: string;
    aiModel: string;
    aiModelId?: string;
    relayModel?: string;
    conversationId?: string;
    reasoningEffort?: 'auto' | 'low' | 'medium' | 'high';
    mode?: 'chat' | 'data' | 'code' | 'builder' | 'project';
  }): Promise<ApiResponse> {
    return this.post(API.AI_CHAT, {
      UserChatMsg: input.question,
      AiModel: input.aiModel,
      ...(input.systemPrompt ? { SystemChatMsg: input.systemPrompt } : {}),
      ...(input.aiModelId ? { AiModelId: input.aiModelId } : {}),
      ...(input.relayModel ? { RelayModel: input.relayModel } : {}),
      ...(input.conversationId ? { ConversationId: input.conversationId } : {}),
      ...(input.reasoningEffort ? { ReasoningEffort: input.reasoningEffort } : {}),
      ...(input.mode ? { Mode: input.mode } : {}),
      OsClient: this.config.osClient,
    }, {
      timeoutMs: Math.max(this.config.requestTimeoutMs ?? 120_000, 330_000),
      operationName: 'Microi AI chat',
    });
  }

  /**
   * 调用当前 MCP 身份和租户绑定的 OCR 网关。网络地址、Provider、认证头和
   * OsClient 均不属于本方法参数，避免 MCP 把后端网关变成任意 HTTP 代理。
   */
  async recognizeOcr(input: OcrRecognizeRequest): Promise<ApiResponse<OcrRecognizeResult>> {
    if (input.ImagePreprocess) {
      const capability = await this.describeOcr();
      if (capability.Code !== 1 || capability.Data?.ImagePreprocessProtocolVersion !== 1) {
        throw new Error('当前 API 未声明 OCR 图片预处理协议 v1，文件未发送。请升级后端并更新 SaaS 引擎应用。');
      }
    }
    if (input.Video) {
      const status = await this.getStatus();
      if (status.Code !== 1 || Number((status.Data as Record<string, unknown> | undefined)?.OcrVideoProtocolVersion) !== 1) {
        throw new Error('当前 API 未声明 OCR 视频协议 v1，请先升级兼容后端；视频未发送。');
      }
    }
    return this.post<OcrRecognizeResult>(API.OCR_RECOGNIZE, input, {
      timeoutMs: OCR_REQUEST_TIMEOUT_MS,
      ...(input.ImagePreprocess ? { allowNativeFallback: false } : {}),
      operationName: `OCR recognize ${input.FileName || 'unnamed file'}`,
    });
  }

  async startOcrTask(input: OcrRecognizeRequest, requestId: string): Promise<ApiResponse<OcrRecognizeResult>> {
    if (!/^[A-Za-z0-9_-]{8,100}$/u.test(requestId)) throw new Error('异步 OCR 需要稳定且有效的 requestId。');
    const capability = await this.describeOcr();
    if (capability.Code !== 1 || capability.Data?.Protocol !== 'Microi.OCR/2'
        || capability.Data?.SupportsBackgroundTasks !== true) {
      throw new Error('当前 API 未安装 OCR 持久任务协议，文件未提交；请先更新 SaaS 引擎应用。');
    }
    if (input.ImagePreprocess && capability.Data?.ImagePreprocessProtocolVersion !== 1) {
      throw new Error('当前 API 未声明 OCR 图片预处理协议 v1，文件未提交。请升级后端并更新 SaaS 引擎应用。');
    }
    if (input.Video) {
      const status = await this.getStatus();
      if (status.Code !== 1 || Number((status.Data as Record<string, unknown> | undefined)?.OcrVideoProtocolVersion) !== 1) {
        throw new Error('当前 API 未声明 OCR 视频协议 v1，视频未提交。');
      }
    }
    return this.post<OcrRecognizeResult>(API.OCR_RECOGNIZE, { ...input, Action: 'Submit', RequestId: requestId }, {
      timeoutMs: 15_000, operationName: 'Submit persistent OCR task', allowNativeFallback: false,
    });
  }

  private describeOcr(): Promise<ApiResponse<Record<string, unknown>>> {
    return this.post<Record<string, unknown>>(API.OCR_RECOGNIZE, { Action: 'Describe' }, {
      timeoutMs: 15_000, operationName: 'OCR capability', allowNativeFallback: false,
    });
  }

  async getOcrTask(taskId: string): Promise<ApiResponse<OcrRecognizeResult>> {
    if (!/^[A-Za-z0-9_-]{1,64}$/u.test(taskId)) throw new Error('OCR taskId 无效。');
    return this.post<OcrRecognizeResult>(API.OCR_RECOGNIZE, { Action: 'Result', TaskId: taskId }, {
      timeoutMs: 15_000, operationName: 'Read owned OCR task result', allowNativeFallback: false,
    });
  }

  /** Calls the current authenticated tenant's server-side translation gateway. */
  async translateText(input: TranslateTextRequest): Promise<ApiResponse<TranslateTextResult>> {
    return this.post<TranslateTextResult>(API.TRANSLATE_TEXT, { Action: 'TranslateText', ...input }, {
      timeoutMs: TRANSLATE_REQUEST_TIMEOUT_MS,
      operationName: 'translate text',
    });
  }

  async detectLanguage(sourceText: string): Promise<ApiResponse<TranslateDetection[]>> {
    return this.post<TranslateDetection[]>(API.TRANSLATE_DETECT, { Action: 'Detect', SourceText: sourceText }, {
      timeoutMs: TRANSLATE_REQUEST_TIMEOUT_MS,
      operationName: 'detect language',
    });
  }

  async listTranslateLanguages(): Promise<ApiResponse<TranslateLanguage[]>> {
    return this.post<TranslateLanguage[]>(API.TRANSLATE_LANGUAGES, { Action: 'Languages' }, {
      timeoutMs: TRANSLATE_REQUEST_TIMEOUT_MS,
      operationName: 'list translation languages',
    });
  }

  async translateFile(input: TranslateFileRequest): Promise<ApiResponse<TranslateFileResult>> {
    return this.post<TranslateFileResult>(API.TRANSLATE_FILE, { Action: 'TranslateFile', ...input }, {
      timeoutMs: TRANSLATE_REQUEST_TIMEOUT_MS,
      operationName: `translate file ${input.FileName}`,
    });
  }

  async suggestTranslation(input: {
    SourceText: string;
    SuggestedText: string;
    FromLang: string;
    Lang: string;
  }): Promise<ApiResponse<TranslateSuggestionResult>> {
    return this.post<TranslateSuggestionResult>(API.TRANSLATE_SUGGEST, { Action: 'Suggest', ...input }, {
      timeoutMs: TRANSLATE_REQUEST_TIMEOUT_MS,
      operationName: 'suggest translation',
    });
  }

  async getTranslateHealth(): Promise<ApiResponse<TranslateHealthResult>> {
    return this.post<TranslateHealthResult>(API.TRANSLATE_HEALTH, { Action: 'Health' }, {
      timeoutMs: TRANSLATE_REQUEST_TIMEOUT_MS,
      operationName: 'translation health',
    });
  }

  async saveEngineCode(apiEngineKey: string, code: string, options?: {
    expectedSourceSha256?: string;
    baseCode?: string;
    functionDescription?: string;
    changeSummary?: string;
    confirmLargeReduction?: boolean;
    v8Limit?: boolean;
    responseType?: 'JSON' | 'String' | 'File' | 'HTML' | 'Stream' | 'HTTP' | 'SignalR';
    apiRoutes?: string | string[];
    /** @deprecated Compatibility alias. true maps to v8Limit=false. */
    v8Unlimited?: boolean;
  }, retries = 1): Promise<ApiResponse> {
    assertSourceIntegrity(code, `保存接口引擎 ${apiEngineKey}`);
    const remoteResult = await this.getEngineCode(apiEngineKey);
    const remote = remoteResult.Code === 1 ? remoteResult.Data : undefined;
    const observedHash = remote?.SourceSha256;
    const baseline = options?.baseCode;
    const expectedHash = options?.expectedSourceSha256 ?? (baseline === undefined ? undefined : v8SourceSha256(baseline));
    if (!expectedHash || (baseline !== undefined && v8SourceSha256(baseline) !== expectedHash)) {
      return { Code: 0, Data: null, Msg: 'SOURCE_BASELINE_REQUIRED：传入编辑前读取的源码正文或 SourceSha256。' };
    }
    const remoteCode = remote?.ApiV8Code ?? remote?.Code ?? '';
    if (!observedHash || observedHash !== v8SourceSha256(remoteCode)) {
      return { Code: 0, Data: null, Msg: '远端缺少可验证的源码提交基线，或读取失败。请核对 API 版本和连接。' };
    }
    const localCode = code;
    if (expectedHash !== observedHash) {
      if (baseline === undefined) {
        return { Code: 409, Data: { SourceSha256: observedHash }, Msg: 'SOURCE_BASELINE_CHANGED：需要编辑前源码执行三方合并。' };
      }
      // 各方改动均参与合并。重叠、二进制或超出大小上限时保留远端和本地原文，拒绝自动覆盖。
      const merged = await mergeV8SourceText(baseline, localCode, remoteCode);
      if (merged === undefined) {
        return { Code: 409, Data: { SourceSha256: observedHash }, Msg: 'SOURCE_MERGE_CONFLICT：本地与远端改动重叠，请核对三份源码并解决冲突。' };
      }
      code = merged;
      assertSourceIntegrity(code, `合并接口引擎 ${apiEngineKey}`);
    }
    const remoteSource = normalizeCodeForComparison(remote?.ApiV8Code || remote?.Code);
    const nextSource = normalizeCodeForComparison(code);
    if (remoteSource.length >= 8000
      && nextSource.length < remoteSource.length * 0.85
      && !options?.confirmLargeReduction) {
      throw new Error(
        `保存接口引擎 ${apiEngineKey} 已拦截：新源码 ${nextSource.length} 字符，远端源码 ${remoteSource.length} 字符，`
        + `减少超过 15%。这可能是长工具结果被截断；确认确需大幅删减时请传 confirmLargeReduction="${apiEngineKey}"。`,
      );
    }
    const prepared = prepareV8VersionedCode({
      kind: 'ApiEngine',
      key: apiEngineKey,
      currentCode: code,
      remoteCode: remote?.ApiV8Code || remote?.Code,
      remoteVersion: remote?.Version,
      functionDescription: options?.functionDescription,
      changeSummary: options?.changeSummary || `保存接口引擎 ${apiEngineKey}`,
    });
    const requestedV8Limit = options?.v8Limit ?? (options?.v8Unlimited === undefined
      ? undefined
      : !options.v8Unlimited);
    const requestedApiRoutes = normalizeApiEngineRoutes(options?.apiRoutes);
    const payload = {
      OsClient: this.config.osClient,
      ApiEngineKey: apiEngineKey,
      ApiV8CodeBase64: Buffer.from(prepared.code, 'utf8').toString('base64'),
      ExpectedSourceSha256: observedHash,
      Version: prepared.version,
      ChangeSummary: prepared.changeHistory,
      ...(requestedV8Limit === undefined ? {} : { V8Limit: requestedV8Limit ? 1 : 0 }),
      ...(options?.responseType === undefined ? {} : { ResponseType: options.responseType }),
      ...(requestedApiRoutes === undefined ? {} : { ApiRoutes: requestedApiRoutes }),
    };
    const matchesReadback = (data: ApiEngine | undefined) =>
      normalizeCodeForComparison(data?.ApiV8Code || data?.Code)
        === normalizeCodeForComparison(prepared.code)
      && (requestedV8Limit === undefined
        || apiEngineV8LimitValue(data) === (requestedV8Limit ? 1 : 0))
      && (options?.responseType === undefined
        || String(data?.ResponseType || 'JSON').toLowerCase() === options.responseType.toLowerCase())
      && (requestedApiRoutes === undefined
        || normalizeApiEngineRoutes(data?.ApiRoutes || '') === requestedApiRoutes);
    try {
      const result = await this.post(API.UPDATE_ENGINE_CODE, payload, {
        timeoutMs: this.writeRequestTimeoutMs,
        operationName: `保存接口引擎 ${apiEngineKey}`,
      });
      if (result.Code === 409 && baseline !== undefined && retries > 0) {
        return this.saveEngineCode(apiEngineKey, localCode, options, retries - 1);
      }
      if (result.Code !== 1
        || (requestedV8Limit === undefined
          && options?.responseType === undefined
          && requestedApiRoutes === undefined)) return result;
      const verification = await this.pollReadback(
        () => this.getEngineCode(apiEngineKey, this.readbackOptions(`回读接口引擎 ${apiEngineKey} V8Limit`)),
        matchesReadback,
      );
      if (!verification.matched) {
        return {
          Code: 0,
          Data: { ApiEngineKey: apiEngineKey, UpdateResponse: result.Data },
          Msg: `保存接口引擎 ${apiEngineKey} 返回成功，但运行配置写后回读不一致：${verification.lastError || '代码或配置不一致'}`,
        };
      }
      return {
        ...result,
        Data: {
          ...(result.Data && typeof result.Data === 'object' ? result.Data as Record<string, unknown> : {}),
          ApiEngineKey: apiEngineKey,
          ...(requestedV8Limit === undefined ? {} : { V8Limit: requestedV8Limit ? 1 : 0 }),
          ...(options?.responseType === undefined ? {} : { ResponseType: options.responseType }),
          ...(requestedApiRoutes === undefined ? {} : { ApiRoutes: requestedApiRoutes }),
          Verified: true,
          Verification: 'readback',
        },
      };
    } catch (error) {
      if (!this.isUncertainWriteError(error)) throw error;
      const verification = await this.pollReadback(
        () => this.getEngineCode(
          apiEngineKey,
          this.readbackOptions(`回读接口引擎 ${apiEngineKey}`),
        ),
        matchesReadback,
      );
      if (verification.matched) {
        return this.recoveredWriteResult(`保存接口引擎 ${apiEngineKey}`, error, {
          ApiEngineKey: apiEngineKey,
          Version: prepared.version,
        });
      }
      throw this.uncertainWriteFailure(`保存接口引擎 ${apiEngineKey}`, error, verification.lastError);
    }
  }

  async updateEngineRuntimeLimit(apiEngineKey: string, v8Limit: boolean): Promise<ApiResponse> {
    const payload = {
      OsClient: this.config.osClient,
      ApiEngineKey: apiEngineKey,
      V8Limit: v8Limit ? 1 : 0,
    };
    const verify = () => this.pollReadback(
      () => this.getEngineCode(
        apiEngineKey,
        this.readbackOptions(`回读接口引擎 ${apiEngineKey} V8Limit`),
      ),
      (remote) => apiEngineV8LimitValue(remote) === (v8Limit ? 1 : 0),
    );
    const operation = `更新接口引擎 ${apiEngineKey} V8Limit`;
    try {
      const result = await this.post(API.UPDATE_ENGINE_CODE, payload, {
        timeoutMs: this.writeRequestTimeoutMs,
        operationName: operation,
      });
      if (result.Code !== 1) return result;
      const verification = await verify();
      if (!verification.matched) {
        return {
          Code: 0,
          Data: { ApiEngineKey: apiEngineKey, UpdateResponse: result.Data },
          Msg: `${operation} 接口返回成功，但远端写后回读不一致：${verification.lastError || '配置不一致'}`,
        };
      }
      return {
        ...result,
        Data: {
          ...(result.Data && typeof result.Data === 'object' ? result.Data as Record<string, unknown> : {}),
          ApiEngineKey: apiEngineKey,
          V8Limit: v8Limit ? 1 : 0,
          Verified: true,
          Verification: 'readback',
        },
      };
    } catch (error) {
      if (!this.isUncertainWriteError(error)) throw error;
      const verification = await verify();
      if (verification.matched) {
        return this.recoveredWriteResult(operation, error, {
          ApiEngineKey: apiEngineKey,
          V8Limit: v8Limit ? 1 : 0,
          Verified: true,
        });
      }
      throw this.uncertainWriteFailure(operation, error, verification.lastError);
    }
  }

  /** @deprecated Use updateEngineRuntimeLimit with positive semantics. */
  async updateEngineRuntimeConfig(apiEngineKey: string, v8Unlimited: boolean): Promise<ApiResponse> {
    return this.updateEngineRuntimeLimit(apiEngineKey, !v8Unlimited);
  }

  async createEngine(data: {
    ApiEngineKey: string;
    ApiName: string;
    Category?: string;
    Code?: string;
    ApiAddress?: string;
    ApiRoutes?: string | string[];
    ResponseType?: 'JSON' | 'String' | 'File' | 'HTML' | 'Stream' | 'HTTP' | 'SignalR';
    V8Limit?: number;
    /** @deprecated Compatibility alias. true maps to V8Limit=0. */
    V8Unlimited?: number;
    functionDescription?: string;
    changeSummary?: string;
  }): Promise<ApiResponse> {
    // 默认 ApiAddress 为 /apiengine/{key}，否则平台路由匹配会 404
    const payload: any = {
      OsClient: this.config.osClient,
      ...data,
    };
    payload.ApiRoutes = normalizeApiEngineRoutes(payload.ApiRoutes) || '';
    if (payload.V8Limit === undefined && payload.V8Unlimited !== undefined) {
      payload.V8Limit = Number(payload.V8Unlimited) === 1 ? 0 : 1;
    }
    delete payload.V8Unlimited;
    const code = typeof payload.Code === 'string' ? payload.Code : (typeof payload.ApiV8Code === 'string' ? payload.ApiV8Code : '');
    assertSourceIntegrity(code, `创建接口引擎 ${data.ApiEngineKey}`);
    const prepared = prepareV8VersionedCode({
      kind: 'ApiEngine',
      key: data.ApiEngineKey,
      currentCode: code,
      functionDescription: payload.functionDescription,
      changeSummary: payload.changeSummary || `创建接口引擎 ${data.ApiEngineKey}`,
      initial: true,
    });
    payload.ApiV8CodeBase64 = Buffer.from(prepared.code, 'utf8').toString('base64');
    payload.Version = prepared.version;
    payload.ChangeSummary = prepared.changeHistory;
    delete payload.Code;
    delete payload.ApiV8Code;
    delete payload.functionDescription;
    delete payload.changeSummary;
    if (!payload.ApiAddress || payload.ApiAddress.trim().length === 0) {
      payload.ApiAddress = `/apiengine/${data.ApiEngineKey}`;
    }
    payload.IsEnable = payload.IsEnable ?? 1;
    payload.StopHttp = payload.StopHttp ?? 0;
    payload.AllowAnonymous = payload.AllowAnonymous ?? 0;
    const operation = `创建接口引擎 ${data.ApiEngineKey}`;
    const verifyCreated = () => this.pollReadback(
      () => this.getEngineCode(
        data.ApiEngineKey,
        this.readbackOptions(`回读新建接口引擎 ${data.ApiEngineKey}`),
      ),
      (remote) => String(remote?.ApiEngineKey || '') === data.ApiEngineKey
        && normalizeCodeForComparison(remote?.ApiV8Code || remote?.Code)
          === normalizeCodeForComparison(prepared.code)
        && (payload.V8Limit === undefined
          || apiEngineV8LimitValue(remote) === (Number(payload.V8Limit) === 1 ? 1 : 0))
        && (payload.ResponseType === undefined
          || String(remote?.ResponseType || 'JSON').toLowerCase()
            === String(payload.ResponseType).toLowerCase())
        && normalizeApiEngineRoutes(remote?.ApiRoutes || '') === payload.ApiRoutes,
    );

    try {
      const result = await this.post(API.CREATE_ENGINE, payload, {
        timeoutMs: this.writeRequestTimeoutMs,
        operationName: operation,
      });
      if (result.Code !== 1) return result;

      const verification = await verifyCreated();
      if (!verification.matched) {
        return {
          Code: 0,
          Data: {
            ApiEngineKey: data.ApiEngineKey,
            CreateResponse: result.Data,
          },
          Msg: `${operation} 接口返回成功，但远端回读未确认新记录：${verification.lastError || '记录或代码不一致'}`,
        };
      }

      return {
        ...result,
        Data: {
          ...(result.Data && typeof result.Data === 'object' ? result.Data as Record<string, unknown> : {}),
          ApiEngineKey: data.ApiEngineKey,
          Verified: true,
          Verification: 'readback',
        },
      };
    } catch (error) {
      if (!this.isUncertainWriteError(error)) throw error;
      const verification = await verifyCreated();
      if (verification.matched) {
        return this.recoveredWriteResult(operation, error, {
          ApiEngineKey: data.ApiEngineKey,
          Version: prepared.version,
          Verified: true,
        });
      }
      throw this.uncertainWriteFailure(operation, error, verification.lastError);
    }
  }

  private async privateFileUploadControlRequest(data: Record<string, unknown>, timeoutMs = 20_000): Promise<ApiResponse> {
    return this.post(API.PRIVATE_FILE_UPLOAD_CONTROL, { ...data, OsClient: this.config.osClient }, {
      timeoutMs,
      operationName: 'private file upload control',
    });
  }

  async privateFileUploadControl(data: Record<string, unknown>, options: { timeoutMs?: number } = {}): Promise<ApiResponse> {
    const action = String(data.Action);
    if (!(PRIVATE_FILE_OPERATIONS as readonly string[]).includes(action)) return this.privateFileUploadControlRequest(data);
    const target = String(data.Target || 'Primary');
    if (!['Primary', 'BackupPrivate', 'BackupPublic'].includes(target)
      || !/^fup1-[a-f0-9]{40}$/u.test(String(data.SessionId))
      || !/^[a-f0-9]{64}$/u.test(String(data.StorageBindingHash))) throw Error('PrivateUploadOperationScopeInvalid');
    if (action === 'PublishPublic' && (target !== 'BackupPublic' || data.PublishPublic !== true)) throw Error('PrivateUploadPublicIntentRequired');
    const scope = { ApiBase: this.config.apiBaseUrl, OsClient: this.config.osClient || '',
      Operation: action as PrivateFileOperation, Target: target, SessionId: String(data.SessionId),
      StorageBindingHash: String(data.StorageBindingHash), ...(data.PublishPublic === true ? { PublishPublic: true as const } : {}) };
    const checkpoint = privateFileOperationCheckpoint(scope);
    const capabilities = await this.privateFileUploadControlRequest({ Action: 'Capabilities', Target: target });
    if (capabilities.Code !== 1) return capabilities;
    const cap = capabilities.Data as Record<string, unknown> | undefined;
    if (cap?.AsyncOperationsProtocol === undefined) {
      // 旧 API 保持原同步语义；已有异步意图时不能降级重新执行一次长写。
      if (readPrivateUploadCheckpoint(checkpoint)?.State === 'Pending') throw Error('PrivateUploadAsyncCapabilityLost');
      return this.privateFileUploadControlRequest(data, 2 * 60 * 60_000);
    }
    if (cap.AsyncOperationsProtocol !== 'PrivateFileOperation/1' || !Array.isArray(cap.AsyncOperations)
      || !PRIVATE_FILE_OPERATIONS.every(item => (cap.AsyncOperations as unknown[]).includes(item))
      || typeof cap.OwnerId !== 'string' || !cap.OwnerId || cap.OwnerId.length > 128) throw Error('PrivateUploadAsyncCapabilityInvalid');
    const status = await this.privateFileUploadControlRequest({ Action: 'Status', Target: target,
      SessionId: scope.SessionId, StorageBindingHash: scope.StorageBindingHash });
    if (status.Code !== 1) return status;
    const baseline = status.Data as Record<string, unknown>;
    if (!baseline || baseline.SessionId !== scope.SessionId || baseline.StorageBindingHash !== scope.StorageBindingHash
      || !Number.isSafeInteger(baseline.TotalSize) || Number(baseline.TotalSize) <= 0 || Number(baseline.TotalSize) > 32 * 1024 ** 3
      || !Number.isSafeInteger(baseline.TotalParts) || baseline.TotalParts !== Math.ceil(Number(baseline.TotalSize) / PRIVATE_UPLOAD_CHUNK_BYTES)
      || !/^[a-f0-9]{64}$/u.test(String(baseline.Sha256))
      || !/^[a-f0-9]{64}$/u.test(String(baseline.FirstPartSha256))) throw Error('PrivateUploadReceiptMismatch');
    // Status 只公开首片摘要；数组长度用于原回执分片总数校验，其余元素不代表完整块摘要清单。
    const plan = { FileName: String(baseline.FileName), TotalSize: Number(baseline.TotalSize), Sha256: String(baseline.Sha256),
      PartSha256: Array.from({ length: Number(baseline.TotalParts) }, () => String(baseline.FirstPartSha256)) };
    validatePrivateUploadReceipt(baseline, plan, target);
    const flightKey = checkpoint + ':' + cap.OwnerId;
    const inFlight = this.privateFileOperations.get(flightKey);
    if (inFlight) return inFlight;
    const journal = beginPrivateFileOperation(checkpoint, { ...scope, OwnerId: cap.OwnerId } as PrivateFileOperationScope);
    const operation = pollPrivateFileOperation({ journal, timeoutMs: options.timeoutMs,
      send: (request, timeoutMs) => this.privateFileUploadControlRequest(request, timeoutMs),
      persist: value => savePrivateFileOperation(checkpoint, value),
      validate: value => {
        validatePrivateUploadReceipt(value, plan, target, true);
        if (value.SessionId !== scope.SessionId || value.StorageBindingHash !== scope.StorageBindingHash) throw Error('PrivateUploadReceiptMismatch');
        if (action !== 'Complete' && value.ReadbackVerifiedNow !== true) throw Error('PrivateUploadCurrentReadbackMissing');
        if (action === 'PublishPublic' || action === 'ProbePublic') validatePublicUploadReadback(value, plan);
      } });
    this.privateFileOperations.set(flightKey, operation);
    try { return await operation; }
    finally { if (this.privateFileOperations.get(flightKey) === operation) this.privateFileOperations.delete(flightKey); }
  }

  async uploadPrivateFileStream(data: { localFilePath: string; target: 'Primary' | 'BackupPrivate' | 'BackupPublic'; requestId: string;
    publishPublic?: boolean; sha256?: string; maxBytes?: number; expectedStorageBindingHash?: string; timeoutMs?: number }): Promise<ApiResponse> {
    if (!/^[A-Za-z0-9_-]{8,128}$/u.test(data.requestId) || !['Primary', 'BackupPrivate', 'BackupPublic'].includes(data.target))
      throw Error('PrivateUploadRequestInvalid');
    if (data.target === 'BackupPublic' && data.publishPublic !== true) throw Error('PrivateUploadPublicIntentRequired');
    if (data.target === 'BackupPublic') {
      const capabilities = await this.privateFileUploadControl({ Action: 'Capabilities', Target: data.target });
      if (capabilities.Code !== 1 || (capabilities.Data as Record<string, unknown> | undefined)?.PublicObjectPublicationProtocol !== 'ExplicitPublicObjectRead/1')
        throw Error('PrivateUploadPublicPublicationBackendUpgradeRequired');
    }
    const file = path.resolve(data.localFilePath);
    const plan = await planPrivateFileUpload(file, data.maxBytes);
    if (data.sha256 && plan.Sha256 !== data.sha256.toLowerCase()) throw Error('PrivateUploadLocalShaMismatch');
    const identity = crypto.createHash('sha256').update(`${this.config.apiBaseUrl}\n${this.config.osClient}\n${this.config.username}\n${data.target}\n${data.requestId}`).digest('hex');
    const checkpoint = privateUploadCheckpointPath(identity);
    const saved = readPrivateUploadCheckpoint(checkpoint);
    if (saved) {
      if (saved.Sha256 !== plan.Sha256 || saved.TotalSize !== plan.TotalSize || saved.FileName !== plan.FileName)
        throw Error('PrivateUploadRequestConflict');
    }
    const expectedBinding = data.expectedStorageBindingHash || String(saved?.StorageBindingHash || '');
    if (saved && data.expectedStorageBindingHash && saved.StorageBindingHash !== data.expectedStorageBindingHash)
      throw Error('PrivateUploadStorageBindingChanged');
    const initiated = await this.privateFileUploadControl({ Action: 'Initiate', Target: data.target,
      RequestId: data.requestId, ...plan, ExpectedStorageBindingHash: expectedBinding, ...(data.target === 'BackupPublic' ? { PublishPublic: true } : {}) });
    if (initiated.Code !== 1) return initiated;
    validatePrivateUploadReceipt(initiated.Data, plan, data.target);
    const state = initiated.Data;
    writePrivateUploadCheckpoint(checkpoint, { ...plan, PartSha256: undefined, SessionId: state.SessionId,
      StorageBindingHash: state.StorageBindingHash });
    if (state.Status === 'Completed') {
      validatePrivateUploadReceipt(state, plan, data.target, true);
      const verified = await this.privateFileUploadControl({ Action: data.target === 'BackupPublic' ? 'PublishPublic' : 'Verify', Target: data.target,
        ...(data.target === 'BackupPublic' ? { PublishPublic: true } : {}),
        SessionId: state.SessionId, StorageBindingHash: state.StorageBindingHash }, { timeoutMs: data.timeoutMs });
      if (verified.Code === 1) {
        validatePrivateUploadReceipt(verified.Data, plan, data.target, true);
        if (verified.Data.ReadbackVerifiedNow !== true) throw Error('PrivateUploadCurrentReadbackMissing');
        if (data.target === 'BackupPublic') validatePublicUploadReadback(verified.Data, plan);
      }
      return verified;
    }
    if (state.Status !== 'Uploading') throw Error('PrivateUploadSessionNotWritable');
    const common = { Target: data.target, SessionId: state.SessionId, StorageBindingHash: state.StorageBindingHash };
    const received = new Map<number, Record<string, unknown>>((Array.isArray(state.Parts) ? state.Parts : []).map(p => [Number(p.Number), p]));
    for (let number = 1; number <= plan.PartSha256.length; number++) {
      const start = (number - 1) * PRIVATE_UPLOAD_CHUNK_BYTES;
      const length = Math.min(PRIVATE_UPLOAD_CHUNK_BYTES, plan.TotalSize - start);
      const sha = plan.PartSha256[number - 1];
      const previous = received.get(number);
      if (previous) {
        if (previous.Sha256 !== sha || previous.Size !== length) throw Error('PrivateUploadResumePartMismatch');
        continue;
      }
      const current = fs.lstatSync(file);
      if (!current.isFile() || current.isSymbolicLink() || current.size !== plan.TotalSize) throw Error('PrivateUploadLocalFileChanged');
      let acknowledged = false;
      for (let attempt = 0; attempt < 3 && !acknowledged; attempt++) {
        try {
          const uploaded = await this.requestBinaryFileRange<Record<string, unknown>>(API.UPLOAD_PRIVATE_FILE_PART, {
            osClient: this.config.osClient || '', target: data.target, sessionId: String(state.SessionId),
            storageBindingHash: String(state.StorageBindingHash), partNumber: String(number), partSha: sha,
          }, file, start, length, 'initial', data.timeoutMs || 30 * 60_000);
          if (uploaded.Code !== 1) return uploaded;
          const proof = uploaded.Data;
          if (proof?.SessionId !== state.SessionId || proof.Number !== number || proof.Size !== length || proof.Sha256 !== sha)
            throw Error('PrivateUploadPartReceiptMismatch');
          acknowledged = true;
        } catch (error) {
          // 网络结果未知时先读取持久回执，再重放同一分片，避免落盘成功却丢响应时重复上传。
          const status = await this.privateFileUploadControl({ Action: 'Status', ...common });
          if (status.Code !== 1) return status;
          validatePrivateUploadReceipt(status.Data, plan, data.target);
          const proof = (Array.isArray(status.Data.Parts) ? status.Data.Parts : []).find(p => p.Number === number);
          if (proof) {
            if (proof.Size !== length || proof.Sha256 !== sha) throw Error('PrivateUploadResumePartMismatch');
            acknowledged = true;
          } else if (attempt === 2) throw error;
        }
      }
      console.error(`[microi-mcp] Private file upload: ${number}/${plan.PartSha256.length} verified parts`);
    }
    const complete = await this.privateFileUploadControl({ Action: 'Complete', ...common }, { timeoutMs: data.timeoutMs });
    if (complete.Code === 1) validatePrivateUploadReceipt(complete.Data, plan, data.target, true);
    if (complete.Code === 1 && data.target === 'BackupPublic') {
      const publicResult = await this.privateFileUploadControl({ Action: 'PublishPublic', PublishPublic: true, ...common }, { timeoutMs: data.timeoutMs });
      if (publicResult.Code === 1) {
        validatePrivateUploadReceipt(publicResult.Data, plan, data.target, true);
        validatePublicUploadReadback(publicResult.Data, plan);
      }
      return publicResult;
    }
    return complete;
  }

  async uploadFileBase64(data: {
    FileName?: string;
    FileByteBase64: string;
    Path?: string;
    FilePathName?: string;
    Limit?: boolean;
    Preview?: boolean;
    TargetTable?: string;
    TargetId?: string;
    TargetField?: string;
  }): Promise<ApiResponse> {
    return this.post(API.UPLOAD_FILE_BASE64, {
      OsClient: this.config.osClient,
      ...data,
    });
  }

  async uploadApplicationAssetStream(data: ApplicationAssetStreamUploadRequest): Promise<ApiResponse> {
    const gateFailure = await this.checkApplicationPublishGate();
    if (gateFailure) return gateFailure;
    const localPath = path.resolve(data.FilePath);
    const stat = fs.lstatSync(localPath);
    if (!stat.isFile() || stat.isSymbolicLink()) {
      throw new Error(`应用资产必须是普通文件且不能是符号链接：${localPath}`);
    }
    const relativeFileName = path.posix.basename(String(data.RelativePath || '').replace(/\\/g, '/'));
    if (!relativeFileName || /[\r\n"]/u.test(relativeFileName)) {
      throw new Error('RelativePath 的文件名不合法');
    }
    // Protocol v3 always uses the durable multipart transport, including for
    // small files. Besides making every stage reconnect-safe, this keeps
    // controlled application releases out of the ordinary interactive-upload
    // daily quota namespace. Legacy v2 callers retain the bounded multipart
    // request below for backwards compatibility.
    if (data.ProtocolVersion === 3) {
      return this.uploadApplicationAssetResumable(data, localPath, stat.size);
    }
    if (stat.size > LEGACY_APPLICATION_ASSET_STREAM_MAX_BYTES) {
      throw new Error(
        `当前文件 ${stat.size} bytes 超过旧版 128MiB 单请求边界；`
        + '请启用 ProtocolVersion=3，MCP 将自动使用 HDFS 分片断点续传。',
      );
    }
    // The server derives and validates the canonical asset name from
    // RelativePath, not from IFormFile.FileName. Keep the multipart transport
    // filename extension-neutral so reverse proxies do not reject ordinary
    // compiled .js/.css assets before ASP.NET Core receives the request.
    const transportFileName = `microi-asset-${data.ExpectedSha256.slice(0, 16)}.bin`;
    const protocolFields: Record<string, string> = {};
    if (data.ProtocolVersion === 3) {
      const nullable = (value: string | null | undefined): string => value === null ? 'null' : String(value ?? '');
      Object.assign(protocolFields, {
        ProtocolVersion: '3',
        PublishMode: 'stage',
        ExpectedGateEpoch: String(data.ExpectedGateEpoch ?? ''),
        RequestFingerprint: String(data.RequestFingerprint ?? ''),
        DeliveryBatchId: String(data.DeliveryBatchId ?? ''),
        SourceManifestHash: String(data.SourceManifestHash ?? ''),
        RuntimeManifestHash: String(data.RuntimeManifestHash ?? ''),
        RouteSnapshotJson: String(data.RouteSnapshotJson ?? ''),
        RouteSnapshotHash: String(data.RouteSnapshotHash ?? ''),
        ExpectedCurrentVersion: String(data.ExpectedCurrentVersion ?? ''),
        ExpectedAppVersion: nullable(data.ExpectedAppVersion),
        ExpectedPublishFence: String(data.ExpectedPublishFence ?? ''),
        ExpectedPublishRowVersion: String(data.ExpectedPublishRowVersion ?? ''),
        ExpectedVersionRowVersion: nullable(data.ExpectedVersionRowVersion),
        ExpectedActivePublishVersionId: nullable(data.ExpectedActivePublishVersionId),
        ExpectedCommittedPublishVersionId: nullable(data.ExpectedCommittedPublishVersionId),
      });
    }
    return this.requestMultipartFile(
      API.UPLOAD_APPLICATION_ASSET_STREAM,
      {
        OsClient: this.config.osClient || '',
        AppIdOrKey: data.AppIdOrKey,
        VersionNo: data.VersionNo,
        RelativePath: data.RelativePath,
        ExpectedSha256: data.ExpectedSha256,
        RequestId: data.RequestId,
        ...protocolFields,
      },
      localPath,
      transportFileName,
      'initial',
      data.TimeoutMs,
    );
  }

  private async getApplicationAssetMultipartStatus(
    appIdOrKey: string,
    sessionId: string,
  ): Promise<ApiResponse<ApplicationAssetMultipartEvidence>> {
    return this.post<ApplicationAssetMultipartEvidence>(
      API.GET_APPLICATION_ASSET_MULTIPART_STATUS,
      {
        OsClient: this.config.osClient,
        AppIdOrKey: appIdOrKey,
        SessionId: sessionId,
      },
      {
        timeoutMs: 2 * 60_000,
        operationName: 'read resumable application asset status',
      },
    );
  }

  private async uploadApplicationAssetResumable(
    data: ApplicationAssetStreamUploadRequest,
    localPath: string,
    totalSize: number,
  ): Promise<ApiResponse> {
    if (!Number.isSafeInteger(totalSize) || totalSize < 0) {
      throw new Error('应用资产大小超出 JavaScript 安全整数范围');
    }
    const immutableProtocol = applicationAssetV3ProtocolPayload(data);
    const initiate = await this.post<ApplicationAssetMultipartEvidence>(
      API.INITIATE_APPLICATION_ASSET_MULTIPART,
      {
        OsClient: this.config.osClient,
        AppIdOrKey: data.AppIdOrKey,
        VersionNo: data.VersionNo,
        RelativePath: data.RelativePath,
        ExpectedSha256: data.ExpectedSha256,
        TotalSize: totalSize,
        RequestedChunkSize: DEFAULT_APPLICATION_ASSET_MULTIPART_CHUNK_BYTES,
        RequestId: data.RequestId,
        ...immutableProtocol,
      },
      {
        timeoutMs: 2 * 60_000,
        operationName: 'initiate resumable application asset upload',
      },
    );
    if (initiate.Code !== 1) return initiate;
    const initiated = initiate.Data;
    const sessionId = String(initiated?.SessionId || '').trim();
    const chunkSize = Number(initiated?.ChunkSize);
    const totalParts = Number(initiated?.TotalParts);
    if (!/^mciau-[a-f0-9]{30}$/u.test(sessionId)
      || !Number.isSafeInteger(chunkSize) || chunkSize < 16 * 1024 * 1024
      || !Number.isSafeInteger(totalParts) || totalParts < 0 || totalParts > 10_000
      || totalParts !== (totalSize === 0 ? 0 : Math.ceil(totalSize / chunkSize))) {
      throw new Error('服务端返回的断点上传 SessionId/ChunkSize/TotalParts 不合法');
    }

    let statusResult = await this.getApplicationAssetMultipartStatus(data.AppIdOrKey, sessionId);
    if (statusResult.Code !== 1) return statusResult;
    const completedStatus = String(statusResult.Data?.Status || '');
    if (completedStatus === 'Succeeded') return statusResult;
    const remoteParts = new Map<number, ApplicationAssetMultipartPartEvidence>();
    for (const part of statusResult.Data?.Parts || []) {
      const number = Number(part.Number);
      if (Number.isSafeInteger(number) && number > 0 && number <= totalParts) {
        remoteParts.set(number, part);
      }
    }

    let uploadedParts = 0;
    let resumedParts = 0;
    for (let partNumber = 1; partNumber <= totalParts; partNumber += 1) {
      const start = (partNumber - 1) * chunkSize;
      const length = Math.min(chunkSize, totalSize - start);
      const sha256 = await sha256LocalFileRange(localPath, start, length);
      const remote = remoteParts.get(partNumber);
      if (remote) {
        if (Number(remote.Size) !== length || String(remote.Sha256 || '') !== sha256) {
          throw new Error(
            `断点会话第 ${partNumber} 块与本地不可变文件不一致；`
            + '已拒绝覆盖，请核对本地文件是否在上传期间发生变化。',
          );
        }
        resumedParts += 1;
        continue;
      }

      let partResult: ApiResponse<ApplicationAssetMultipartEvidence> | undefined;
      for (let attempt = 0; attempt < 5; attempt += 1) {
        try {
          partResult = await this.requestBinaryFileRange<ApplicationAssetMultipartEvidence>(
            API.UPLOAD_APPLICATION_ASSET_MULTIPART_PART,
            {
              osClient: this.config.osClient || '',
              sessionId,
              partNumber: String(partNumber),
              expectedPartSha256: sha256,
            },
            localPath,
            start,
            length,
            'initial',
            data.TimeoutMs,
          );
          if (partResult.Code === 1) break;
          if (attempt === 4) return partResult;
        } catch (error) {
          // The response may have been lost after HDFS and the durable CAS both
          // succeeded. Read the checkpoint before replaying the same bytes.
          statusResult = await this.getApplicationAssetMultipartStatus(data.AppIdOrKey, sessionId);
          const checkpoint = (statusResult.Data?.Parts || [])
            .find(item => Number(item.Number) === partNumber);
          if (statusResult.Code === 1
            && checkpoint
            && Number(checkpoint.Size) === length
            && String(checkpoint.Sha256 || '') === sha256) {
            partResult = statusResult;
            break;
          }
          if (attempt === 4) throw error;
          await new Promise(resolve => setTimeout(resolve, 500 * (attempt + 1)));
        }
      }
      if (!partResult || partResult.Code !== 1) {
        return partResult || {
          Code: 0,
          Data: null,
          Msg: `第 ${partNumber} 块上传没有返回终态`,
        };
      }
      uploadedParts += 1;
      if (partNumber === 1 || partNumber % 20 === 0 || partNumber === totalParts) {
        console.error(
          `[microi-mcp] Resumable HDFS asset ${data.RelativePath}: ${partNumber}/${totalParts}`,
        );
      }
    }

    try {
      const complete = await this.post<ApplicationAssetMultipartEvidence>(
        API.COMPLETE_APPLICATION_ASSET_MULTIPART,
        {
          OsClient: this.config.osClient,
          AppIdOrKey: data.AppIdOrKey,
          SessionId: sessionId,
        },
        {
          timeoutMs: MAX_STREAM_UPLOAD_TIMEOUT_MS,
          maxTimeoutMs: MAX_STREAM_UPLOAD_TIMEOUT_MS,
          operationName: 'complete resumable application asset upload',
        },
      );
      if (complete.Code === 1 && complete.Data && typeof complete.Data === 'object') {
        return {
          ...complete,
          Data: {
            ...complete.Data,
            UploadedInThisRun: uploadedParts,
            ResumedParts: resumedParts,
          },
        };
      }
      return complete;
    } catch (error) {
      const recovered = await this.getApplicationAssetMultipartStatus(data.AppIdOrKey, sessionId);
      if (recovered.Code === 1 && String(recovered.Data?.Status || '') === 'Succeeded') {
        return {
          ...recovered,
          Data: {
            ...recovered.Data,
            RecoveredAfterTransportError: true,
            UploadedInThisRun: uploadedParts,
            ResumedParts: resumedParts,
          },
          Msg: '完成请求响应中断，但已通过会话回读确认最终对象 Prepared。',
        };
      }
      throw error;
    }
  }

  async finalizeApplicationStreamPublish(data: ApplicationAssetStreamFinalizeRequest): Promise<ApiResponse> {
    return this.post(API.FINALIZE_APPLICATION_STREAM_PUBLISH, {
      OsClient: this.config.osClient,
      ...data,
    }, {
      timeoutMs: 10 * 60_000,
      operationName: 'finalize application stream publish',
    });
  }

  async getMicroService(msKey: string): Promise<ApiResponse> {
    return this.post(API.GET_MICRO_SERVICE, {
      OsClient: this.config.osClient,
      MsKey: msKey,
    });
  }

  async listApplications(data: Record<string, unknown> = {}): Promise<ApiResponse> {
    return this.post(API.LIST_APPLICATIONS, {
      OsClient: this.config.osClient,
      ...data,
    });
  }

  async getApplicationContext(data: Record<string, unknown>): Promise<ApiResponse> {
    return this.post(API.GET_APPLICATION_CONTEXT, {
      OsClient: this.config.osClient,
      ...data,
    });
  }

  async getApplicationFile(data: Record<string, unknown>): Promise<ApiResponse> {
    return this.post(API.GET_APPLICATION_FILE, {
      OsClient: this.config.osClient,
      ...data,
    });
  }

  async createMicroService(data: Record<string, unknown>): Promise<ApiResponse> {
    return this.post(API.CREATE_MICRO_SERVICE, {
      OsClient: this.config.osClient,
      ...data,
    });
  }

  async syncMicroServiceSource(data: Record<string, unknown>): Promise<ApiResponse> {
    return this.post(API.SYNC_MICRO_SERVICE_SOURCE, {
      OsClient: this.config.osClient,
      ...data,
    }, {
      // This legacy endpoint switches the complete source in one request and
      // has no idempotency key. A lost fetch response is resolved by the MCP
      // sync helper's full source readback; requestJson must not replay it via
      // the native transport first.
      allowNativeFallback: false,
      operationName: 'legacy private microservice source sync',
    });
  }

  /**
   * Stage one private source file as raw multipart bytes. The source endpoint
   * deliberately rejects ContentEncoding, so gzip fallback stays disabled.
   * DeliveryBatchId + RelativePath + ExpectedSha256 makes an exact replay
   * idempotent after a dropped response.
   */
  async stageMicroServiceSourceFile(data: MicroServiceSourceStageRequest): Promise<ApiResponse> {
    const localPath = path.resolve(data.FilePath);
    const stat = fs.lstatSync(localPath);
    if (!stat.isFile() || stat.isSymbolicLink()) {
      throw new Error(`微服务源码必须是普通文件且不能是符号链接：${localPath}`);
    }
    if (stat.size !== data.ExpectedSize) {
      throw new Error(`微服务源码大小在清单生成后发生变化：${data.RelativePath}`);
    }

    const source = data.MicroService || {};
    const fields: Record<string, string> = {
      OsClient: this.config.osClient || '',
      AppIdOrKey: data.AppIdOrKey,
      RelativePath: data.RelativePath,
      ExpectedSha256: data.ExpectedSha256,
      ExpectedSize: String(data.ExpectedSize),
      DeliveryBatchId: data.DeliveryBatchId,
    };
    for (const field of [
      'MsKey', 'MicroServiceKey', 'AppKey', 'MsName', 'Name', 'AppName',
      'ApplicationType', 'AppType', 'Category', 'Description', 'Remark',
    ]) {
      const value = source[field];
      if (value !== undefined && value !== null) fields[field] = String(value);
    }

    return this.requestMultipartFile(
      API.STAGE_MICRO_SERVICE_SOURCE_FILE,
      fields,
      localPath,
      `microi-source-${data.ExpectedSha256.slice(0, 16)}.bin`,
      'initial',
      data.TimeoutMs,
      undefined,
      false,
    );
  }

  async finalizeMicroServiceSourceManifest(
    data: MicroServiceSourceFinalizeRequest,
  ): Promise<ApiResponse> {
    return this.post(API.FINALIZE_MICRO_SERVICE_SOURCE_MANIFEST, {
      OsClient: this.config.osClient,
      ...data,
    }, {
      timeoutMs: 10 * 60_000,
      operationName: 'finalize private microservice source manifest',
    });
  }

  async clearApplicationSource(data: Record<string, unknown>): Promise<ApiResponse> {
    return this.post(API.CLEAR_APPLICATION_SOURCE, {
      OsClient: this.config.osClient,
      ...data,
    }, {
      timeoutMs: 10 * 60_000,
      operationName: 'clear application source',
    });
  }

  async publishMicroService(data: Record<string, unknown>): Promise<ApiResponse> {
    const gateFailure = await this.checkApplicationPublishGate();
    if (gateFailure) return gateFailure;
    return this.post(API.PUBLISH_MICRO_SERVICE, {
      OsClient: this.config.osClient,
      ...data,
    });
  }

  async probeMicroAppEntry(msKey: string): Promise<{
    ok: boolean;
    url: string;
    status?: number;
    contentType?: string;
    bodyBytes?: number;
    hasHead?: boolean;
    hasBody?: boolean;
    error?: string;
  }> {
    const url = buildMicroAppEntryUrl(this.config.apiBaseUrl, this.config.osClient || '', msKey);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'text/html,application/xhtml+xml' },
        redirect: 'follow',
        signal: controller.signal,
      });
      const contentType = response.headers.get('content-type') || '';
      const contentLength = Number(response.headers.get('content-length') || 0);
      if (Number.isFinite(contentLength) && contentLength > 2 * 1024 * 1024) {
        await response.body?.cancel();
        return {
          ok: false,
          url,
          status: response.status,
          contentType,
          bodyBytes: contentLength,
          error: 'MicroApp entry exceeds the 2MB probe limit',
        };
      }
      const body = Buffer.from(await response.arrayBuffer());
      const bodyBytes = body.byteLength;
      const html = body.toString('utf8');
      const hasHead = /<head(?:\s|>)/iu.test(html);
      const hasBody = /<body(?:\s|>)/iu.test(html);
      const ok = response.ok
        && contentType.toLowerCase().includes('text/html')
        && bodyBytes > 0
        && hasHead
        && hasBody;
      return {
        ok,
        url,
        status: response.status,
        contentType,
        bodyBytes,
        hasHead,
        hasBody,
        ...(!response.ok
          ? { error: `HTTP ${response.status} ${response.statusText}` }
          : !ok ? { error: 'MicroApp entry is not a complete HTML document with <head> and <body>' } : {}),
      };
    } catch (error) {
      return {
        ok: false,
        url,
        error: controller.signal.aborted
          ? 'MicroApp entry probe timed out after 10000ms'
          : error instanceof Error ? error.message : String(error),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async getTableData(tableName: string, query: Record<string, unknown> = {}): Promise<ApiResponse> {
    return this.post(API.FORM_GET_TABLE_DATA, {
      OsClient: this.config.osClient,
      Operation: 'query', TableName: tableName, Query: query,
    });
  }

  async addFormData(tableName: string, row: Record<string, unknown>): Promise<ApiResponse> {
    return this.post(API.FORM_ADD_FORM_DATA, {
      OsClient: this.config.osClient,
      Operation: 'add', TableName: tableName, Row: row, ConfirmExecution: tableName,
    });
  }

  async updateFormData(tableName: string, row: Record<string, unknown>): Promise<ApiResponse> {
    return this.post(API.FORM_UPT_FORM_DATA, {
      OsClient: this.config.osClient,
      Operation: 'update', TableName: tableName, Row: row, ConfirmExecution: tableName,
    });
  }

  async getEventCode(
    formEngineKey: string,
    eventType: string,
    options: RequestOptions = {},
  ): Promise<ApiResponse<V8Event>> {
    // 历史文档名 DataFilterV8 对应运行时真实字段 ServerDataV8。
    // 直接把别名写入 diy_table 会得到成功响应，却不会执行脱敏/过滤。
    eventType = normalizeTableV8Event(eventType);
    return this.post(API.GET_EVENT_CODE, {
      OsClient: this.config.osClient,
      FormEngineKey: formEngineKey,
      EventType: eventType,
    }, options);
  }

  async saveEventCode(formEngineKey: string, eventType: string, code: string, options?: {
    functionDescription?: string; changeSummary?: string; expectedSourceSha256?: string; baseCode?: string;
  }, retries = 1): Promise<ApiResponse> {
    eventType = normalizeTableV8Event(eventType);
    assertSourceIntegrity(code, `保存 V8 事件 ${formEngineKey}/${eventType}`);
    const baseline = options?.baseCode;
    const expectedHash = options?.expectedSourceSha256 ?? (baseline === undefined ? undefined : v8SourceSha256(baseline));
    if (!expectedHash || (baseline !== undefined && v8SourceSha256(baseline) !== expectedHash)) {
      return { Code: 0, Data: null, Msg: 'SOURCE_BASELINE_REQUIRED：传入编辑前读取的源码正文或 SourceSha256。' };
    }
    const remoteResult = await this.getEventCode(formEngineKey, eventType);
    const remote = remoteResult.Code === 1 ? remoteResult.Data : undefined;
    const remoteCode = remote?.V8Code ?? remote?.Code ?? '';
    const observedHash = remote?.SourceSha256;
    if (!observedHash || observedHash !== v8SourceSha256(remoteCode)) {
      return { Code: 0, Data: null, Msg: '远端缺少可验证的表单事件基线，或读取失败。请核对 API 版本和连接。' };
    }
    const localCode = code;
    if (expectedHash !== observedHash) {
      const merged = baseline === undefined ? undefined : await mergeV8SourceText(baseline, localCode, remoteCode);
      if (merged === undefined) {
        return { Code: 409, Data: { SourceSha256: observedHash }, Msg: 'SOURCE_MERGE_CONFLICT：请用原始基线核对表单事件的双方修改。' };
      }
      code = merged;
      assertSourceIntegrity(code, `合并表单事件 ${formEngineKey}/${eventType}`);
    }
    const prepared = !code.trim() ? { code: '', version: undefined, changeHistory: undefined } : prepareV8VersionedCode({
      kind: 'V8Event',
      key: formEngineKey,
      eventType,
      currentCode: code,
      remoteCode: remote?.V8Code || remote?.Code,
      remoteVersion: remote?.Version,
      functionDescription: options?.functionDescription,
      changeSummary: options?.changeSummary || `保存 V8 事件 ${formEngineKey}/${eventType}`,
    });
    const payload = {
      OsClient: this.config.osClient,
      FormEngineKey: formEngineKey,
      EventType: eventType,
      V8Code: prepared.code,
      ExpectedSourceSha256: observedHash,
      ...(prepared.version ? { Version: prepared.version, ChangeHistory: prepared.changeHistory } : {}),
    };
    try {
      const result = await this.post(API.UPDATE_EVENT_CODE, payload, {
        timeoutMs: this.writeRequestTimeoutMs,
        operationName: `保存 V8 事件 ${formEngineKey}/${eventType}`,
      });
      if (result.Code === 409 && baseline !== undefined && retries > 0) {
        return this.saveEventCode(formEngineKey, eventType, localCode, options, retries - 1);
      }
      return result;
    } catch (error) {
      if (!this.isUncertainWriteError(error)) throw error;
      const verification = await this.pollReadback(
        () => this.getEventCode(
          formEngineKey,
          eventType,
          this.readbackOptions(`回读 V8 事件 ${formEngineKey}/${eventType}`),
        ),
        (data) => normalizeCodeForComparison(data?.V8Code || data?.Code)
          === normalizeCodeForComparison(prepared.code),
      );
      if (verification.matched) {
        return this.recoveredWriteResult(`保存 V8 事件 ${formEngineKey}/${eventType}`, error, {
          FormEngineKey: formEngineKey,
          EventType: eventType,
          Version: prepared.version,
        });
      }
      throw this.uncertainWriteFailure(`保存 V8 事件 ${formEngineKey}/${eventType}`, error, verification.lastError);
    }
  }

  async getEventList(keyword?: string): Promise<ApiResponse<V8Event[] | ListEnvelope<V8Event>>> {
    return this.post(API.GET_EVENT_LIST, {
      OsClient: this.config.osClient,
      ...(keyword ? { _SearchKey: keyword } : {}),
    });
  }

  async getWorkflowV8EventList(flowDesignId?: string): Promise<ApiResponse<WorkflowV8EventListData>> {
    return this.post(API.GET_WORKFLOW_V8_EVENT_LIST, {
      OsClient: this.config.osClient,
      ...(flowDesignId ? { FlowDesignId: flowDesignId } : {}),
    });
  }

  async getWorkflowV8EventCode(nodeId: string, eventType: string, flowDesignId?: string): Promise<ApiResponse<WorkflowNodeV8Event>> {
    return this.post(API.GET_WORKFLOW_V8_EVENT_CODE, {
      OsClient: this.config.osClient,
      ...(flowDesignId ? { FlowDesignId: flowDesignId } : {}),
      NodeId: nodeId,
      EventType: eventType,
    });
  }

  async saveWorkflowV8EventCode(nodeId: string, eventType: string, code: string, options?: { flowDesignId?: string; functionDescription?: string; changeSummary?: string }): Promise<ApiResponse> {
    assertSourceIntegrity(code, `保存流程节点 V8 ${nodeId}/${eventType}`);
    let remote: WorkflowNodeV8Event | undefined;
    try {
      const remoteResult = await this.getWorkflowV8EventCode(nodeId, eventType, options?.flowDesignId);
      remote = remoteResult.Code === 1 ? remoteResult.Data : undefined;
    } catch {
      remote = undefined;
    }
    const shouldClear = !code.trim();
    const payload: Record<string, unknown> = {
      OsClient: this.config.osClient,
      ...(options?.flowDesignId ? { FlowDesignId: options.flowDesignId } : {}),
      NodeId: nodeId,
      EventType: eventType,
    };
    if (shouldClear) {
      payload.V8Code = '';
    } else {
      const workflowKey = `${options?.flowDesignId || remote?.FlowDesignId || 'workflow'}/${nodeId}`;
      const prepared = prepareV8VersionedCode({
        kind: 'Workflow',
        key: workflowKey,
        eventType,
        currentCode: code,
        remoteCode: remote?.V8Code || remote?.Code,
        remoteVersion: remote?.Version,
        functionDescription: options?.functionDescription,
        changeSummary: options?.changeSummary || `保存流程节点 V8 ${nodeId}/${eventType}`,
      });
      payload.V8CodeBase64 = Buffer.from(prepared.code, 'utf8').toString('base64');
      payload.Version = prepared.version;
      payload.ChangeHistory = prepared.changeHistory;
    }
    return this.post(API.UPDATE_WORKFLOW_V8_EVENT_CODE, payload);
  }

  // ---------- 低代码系统设计 API 方法 ----------

  async createTable(name: string, description?: string, options?: {
      Tabs?: string; IsTree?: number; ReadPrimary?: number | null; FieldDescriptionMode?: string | null; Column?: number;
    FormOpenType?: string; FormOpenWidth?: string; FormOpenHeight?: string | null;
    V8Limit?: number;
    /** @deprecated Compatibility alias. Prefer V8Limit; 1 maps to V8Limit=0. */
    V8Unlimited?: number;
  }): Promise<ApiResponse> {
    const payload: Record<string, unknown> = { ...(options || {}) };
    if (payload.V8Limit === undefined && payload.V8Unlimited !== undefined) {
      payload.V8Limit = Number(payload.V8Unlimited) === 1 ? 0 : 1;
    }
    delete payload.V8Unlimited;
    const readPrimary = payload.ReadPrimary;
    if (readPrimary !== undefined && readPrimary !== null && readPrimary !== 0 && readPrimary !== 1)
      throw new Error('ReadPrimary 只允许 null、0 或 1');
    delete payload.ReadPrimary;
    const descriptionMode = fieldDescriptionModeValue(payload);
    delete payload.FieldDescriptionMode;
    const dialogHeight = payload.FormOpenHeight;
    delete payload.FormOpenHeight;
    const created = await this.post(API.CREATE_TABLE, {
      OsClient: this.config.osClient,
      Name: name,
      Description: description || '',
      ...payload,
    });
    // 复用标准更新协议及后端主库回读；旧 create_table 路由不会静默丢弃新配置。
    if (created.Code !== 1 || (readPrimary === undefined && descriptionMode === undefined && dialogHeight === undefined)) return created;
    const tableId = (created.Data as { TableId?: string; Id?: string })?.TableId
      || (created.Data as { Id?: string })?.Id;
    if (!tableId) return { Code: 0, Data: null, Msg: '表创建后缺少 TableId，未配置请求的表属性' };
    const requested = { ...(readPrimary !== undefined ? { ReadPrimary: readPrimary } : {}), ...(descriptionMode !== undefined ? { FieldDescriptionMode: descriptionMode } : {}), ...(dialogHeight !== undefined ? { FormOpenHeight: dialogHeight } : {}) };
    const configured = await this.updateTable({ Id: tableId, ...requested });
    if (configured.Code !== 1) return configured;
    return { ...created, Data: { ...(created.Data as object), ...requested } };
  }

  async repairFixedAuditFields(input: { tableId?: string; tableName?: string }): Promise<ApiResponse> {
    return this.post(API.REPAIR_FIXED_AUDIT_FIELDS, {
      OsClient: this.config.osClient,
      TableId: input.tableId,
      TableName: input.tableName,
    });
  }

  async addField(data: {
    TableId: string; Name: string; Label: string;
    Type?: string; Component?: string;
    Visible?: number; AppVisible?: number;
    Tab?: string; TableWidth?: number; TableAlign?: string | null; Sort?: number;
    NameConfirm?: number; Readonly?: number;
    NotEmpty?: number; Unique?: number;
    DefaultValue?: string; Placeholder?: string;
    FormWidth?: number | null; Data?: string; Config?: string; V8Code?: string;
    Description?: string; Encrypt?: number; InTableEdit?: number;
  }): Promise<ApiResponse> {
    const checked = validateFieldQuality(data);
    if (checked.errors.length) throw new Error(`字段配置不合法：${checked.errors.join('; ')}`);
    return this.post(API.ADD_FIELD, {
      OsClient: this.config.osClient,
      ...data,
      Visible: data.Visible ?? 1,
      AppVisible: data.AppVisible ?? 1,
    });
  }

  async deleteField(data: { Id: string; TableId?: string; Name?: string }): Promise<ApiResponse> {
    return this.post(API.DELETE_FIELD, {
      OsClient: this.config.osClient,
      ...data,
    });
  }

  async updateField(patch: Record<string, unknown>): Promise<ApiResponse> {
    tableAlignValue(patch);
    // 更新路径也检查显式配置，但不补写未传属性或用默认值覆盖原配置。
    if (patch.Config !== undefined) {
      const checked = validateFieldQuality(patch);
      if (checked.errors.length) throw new Error(`字段配置不合法：${checked.errors.join('; ')}`);
    }
    return this.post(API.UPDATE_FIELD, {
      OsClient: this.config.osClient,
      ...patch,
    });
  }

  async updateFieldList(patch: Record<string, unknown>): Promise<ApiResponse> {
    if (Array.isArray(patch.FieldList)) for (const field of patch.FieldList) tableAlignValue(field as Record<string, unknown>);
    return this.post(API.UPDATE_FIELD_LIST, {
      OsClient: this.config.osClient,
      ...patch,
    });
  }

  async getFieldList(tableName?: string, tableId?: string): Promise<ApiResponse> {
    return this.post(API.GET_FIELD_LIST, {
      OsClient: this.config.osClient,
      TableName: tableName,
      TableId: tableId,
    });
  }

  async updateTable(patch: Record<string, unknown>): Promise<ApiResponse> {
    fieldDescriptionModeValue(patch);
    const visibility = normalizeFormNavigationVisibility(patch.FormNavigationVisibility);
    const payload = { ...patch };
    delete payload.FormNavigationVisibility;
    if (visibility && Object.keys(visibility).length) {
      if (!patch.Id && !patch.Name) throw new Error('设置分组导航开关需要表 Id 或表名');
      const where = [];
      if (patch.Id) where.push(['Id', '=', patch.Id]);
      if (patch.Name) where.push(['Name', '=', patch.Name]);
      // 系统表读取沿用 MCP 当前租户及后台权限；读失败或目标不唯一时不执行写入。
      const current = await this.getTableData('diy_table', {
        _Where: where, _SelectFields: ['Id', 'Name', 'FormPresentation'], _PageSize: 2,
      });
      if (current.Code !== 1) return current;
      if (!Array.isArray(current.Data) || current.Data.length !== 1 || !current.Data[0].Id
        || (current.DataCount != null && current.DataCount !== 1)) return { Code: 0, Data: null, Msg: '表单配置不存在或目标不唯一，未修改导航开关' };
      if ((patch.Id && String(current.Data[0].Id).toLowerCase() !== String(patch.Id).toLowerCase())
        || (patch.Name && String(current.Data[0].Name).toLowerCase() !== String(patch.Name).toLowerCase())) {
        return { Code: 0, Data: null, Msg: '回读的表单与指定目标不一致，未修改导航开关' };
      }
      payload.Id = current.Data[0].Id;
      payload.FormPresentation = mergeFormNavigationVisibility(
        Object.hasOwn(payload, 'FormPresentation') ? payload.FormPresentation : current.Data[0].FormPresentation, visibility);
    }
    return this.post(API.UPDATE_TABLE, {
      OsClient: this.config.osClient,
      ...payload,
    });
  }

  async refreshSchemaCache(tables: string[]): Promise<ApiResponse> {
    return this.post(API.REFRESH_SCHEMA_CACHE, {
      OsClient: this.config.osClient,
      Tables: tables,
    });
  }

  async setEngineAnonymous(apiEngineKeys: string[], allowAnonymous = 1): Promise<ApiResponse> {
    return this.post(API.SET_ENGINE_ANONYMOUS, {
      OsClient: this.config.osClient,
      ApiEngineKeys: apiEngineKeys,
      AllowAnonymous: allowAnonymous,
    });
  }

  async setEngineRoles(data: Record<string, unknown>): Promise<ApiResponse> {
    return this.post(API.SET_ENGINE_ROLES, {
      OsClient: this.config.osClient,
      ...data,
    });
  }

  async generateMiniMaxMusic(data: Record<string, unknown>): Promise<ApiResponse> {
    return this.post(API.GENERATE_MINIMAX_MUSIC, data, {
      timeoutMs: 10 * 60_000,
      operationName: 'generate MiniMax music',
    });
  }

  async listFileCabinetObjects(path: string, limit: boolean): Promise<ApiResponse> {
    return this.post('/api/HDFS/ListObjects', {
      OsClient: this.config.osClient,
      Path: path,
      Limit: limit,
    });
  }

  /** 专用安全路由，旧 API 的 404/未知结果绝不改走普通递归 DeleteObject。 */
  async deleteEmptyDirectoryMarker(filePathName: string, limit: boolean): Promise<ApiResponse> {
    const result = await this.post('/api/HDFS/DeleteEmptyDirectoryMarker', {
      OsClient: this.config.osClient,
      FilePathName: filePathName,
      Limit: limit,
      EmptyDirectoryOnly: true,
    }, { allowNativeFallback: false, operationName: 'delete exact empty directory marker' });
    const data = result.Data as { DeletionMode?: unknown; VerifiedAbsent?: unknown } | null | undefined;
    if (result.Code === 1 && (data?.DeletionMode !== 'EmptyDirectoryMarkerOnly' || data.VerifiedAbsent !== true)) {
      throw new Error('Empty marker deletion protocol was not verified; retain the original request and perform readback.');
    }
    return result;
  }

  async getFileCabinetOfficeMeta(filePathName: string, sysMenuId: string, limit: boolean): Promise<ApiResponse> {
    return this.post('/api/HDFS/GetFileCabinetOfficeMeta', {
      OsClient: this.config.osClient,
      FilePathName: filePathName,
      SysMenuId: sysMenuId,
      Limit: limit,
    });
  }

  /**
   * 图片生成只负责以稳定 RequestId 创建持久任务。Code=2 表示已排队，
   * 调用方必须继续查询同一个 TaskId，不能因超时更换 RequestId 重复消费额度。
   */
  async generateMiniMaxImage(data: Record<string, unknown>): Promise<ApiResponse> {
    return this.post(API.GENERATE_MINIMAX_IMAGE, data, {
      timeoutMs: 30_000,
      operationName: 'queue MiniMax image task',
      allowNativeFallback: false,
    });
  }

  async getMiniMaxImageTask(taskId: string): Promise<ApiResponse> {
    return this.get(API.GET_MINIMAX_IMAGE_TASK, { taskId }, {
      timeoutMs: 30_000,
      operationName: 'read MiniMax image task',
    });
  }

  /** 恢复仅重新下载既有供应商结果；后端保证不会重新发起图片生成。 */
  async recoverMiniMaxImageTask(taskId: string): Promise<ApiResponse> {
    return this.post(`${API.RECOVER_MINIMAX_IMAGE_TASK}?taskId=${encodeURIComponent(taskId)}`, {}, {
      timeoutMs: 30_000,
      operationName: 'recover MiniMax image result',
      allowNativeFallback: false,
    });
  }

  /** 只读：当前租户实时可用的图像/视频/音乐/配音模型目录（含安全投影，不含密钥）。 */
  async getMediaModels(): Promise<ApiResponse> {
    return this.get(API.GET_MEDIA_MODELS, {}, {
      timeoutMs: 30_000,
      operationName: 'read live media model catalog',
    });
  }

  /** 固定 AI 动作路由；POST 不回退到第二传输，避免超时后重复推理或计费。 */
  async runAiRuntime(action: string, payload: Record<string, unknown>): Promise<ApiResponse> {
    const native = ['CreateMiniMaxVideo','GetMiniMaxVideoTask','GetMiniMaxVideoFile','PersistMiniMaxVideoFile','GenerateMiniMaxSpeech'];
    const managed = ['ListModels','GetMediaModels','GetLocalMediaModels','QueueLocalMedia','GetLocalMediaTask','GetTimelineExportCapabilities','InspectTimelineSource','InspectPrivateAudioAsset','QueueTimelineExport','GetTimelineExportTask','RecognizeIntent','Chat','NL2SQL','NL2V8EngineSync',
      'GenerateMiniMaxImage','GetMiniMaxImageTask','RecoverMiniMaxImageTask','ProcessImage','GenerateMiniMaxMusic',
      'GetMiniMaxMusicTask','RecoverMiniMaxMusicTask','ListConversationSummaries','GetConversationRecords','UpdateConversationTitle'];
    if (!native.includes(action) && !managed.includes(action)) throw new Error('Unsupported AI action.');
    return this.post(native.includes(action) ? `/api/Ai/${action}` : '/apiengine/platform-ai-runtime',
      {...payload,Action:action}, {timeoutMs: 10 * 60_000, operationName:'AI '+action,allowNativeFallback:false});
  }

  /**
   * 只读：MiniMax Token Plan 官方额度回读。生成前先预检可避免多路并发把
   * 图片/视频窗口额度打满后再盲目排队。
   */
  async getMiniMaxTokenPlanRemains(): Promise<ApiResponse> {
    return this.get(API.GET_MINIMAX_TOKEN_PLAN_REMAINS, {}, {
      timeoutMs: 30_000,
      operationName: 'read MiniMax token plan remains',
    });
  }

  async generateMiniMaxSpeech(data: Record<string, unknown>): Promise<ApiResponse> {
    return this.post(API.GENERATE_MINIMAX_SPEECH, data, {
      timeoutMs: 10 * 60_000,
      operationName: 'generate MiniMax speech',
    });
  }

  async createModule(data: {
    Name: string; DiyTableId?: string; ParentId?: string;
    ComponentName?: string; ComponentPath?: string;
    Display?: number; AppDisplay?: number; HasChild?: number;
    OpenType?: string; FlowDesignId?: string; Url?: string; Sort?: number;
    Icon?: string; IconClass?: string; SearchFieldIds?: string; TableDiyFieldIds?: string;
    DefaultOrderBy?: string; SqlWhere?: string;
    MenuBadgeEnabled?: number; MenuBadgeApiEngineKey?: string;
    HideFormFieldSearch?: number; HideFormRecordSearch?: number; HideFormRecordCount?: number;
    EnableViewSchema?: number; ViewSchemaVersion?: string;
    ViewConfigVersion?: number; ViewSchema?: string;
    // 业务按钮 / 高级配置（JSON 字符串）
    MoreBtns?: string; FormBtns?: string; BatchSelectMoreBtns?: string;
    PageTabs?: string; ExportMoreBtns?: string; PageBtns?: string;
    SortFieldIds?: string; NotShowFields?: string;
    SqlJoin?: string; JoinTables?: string; SelectFields?: string;
    StatisticsFields?: string;
    InTableEdit?: number; InTableEditFields?: string;
    MobileListFields?: string;
    CardTitleTagFields?: string; CardBottomTagFields?: string;
    IsMicroiService?: number;
    MicroServiceId?: string;
    MicroServicePageId?: string;
    MicroServiceRoutePath?: string;
    MicroServiceKey?: string;
  }): Promise<ApiResponse> {
    const desiredIconClass = resolveMenuIconClass(data.Name, data.IconClass, data.Icon);
    const result = await this.post(API.CREATE_MODULE, {
      OsClient: this.config.osClient,
      ...data,
      IconClass: desiredIconClass,
      Display: data.Display ?? 1,
      AppDisplay: data.AppDisplay ?? 1,
    });
    if (result.Code !== 1) return result;

    const hasMicroServiceBinding = Boolean(
      data.IsMicroiService === 1
      || data.MicroServiceId
      || data.MicroServicePageId
      || data.MicroServiceRoutePath,
    );
    const hasWorkflowBinding = data.OpenType === 'WorkFlow';
    const responseData = result.Data && typeof result.Data === 'object'
      ? result.Data as Record<string, unknown>
      : {};
    const moduleId = String(responseData.ModuleId || responseData.Id || '');
    if (!moduleId) {
      return {
        Code: 0,
        Data: { CreateResponse: result.Data },
        Msg: '菜单已创建，但返回结果缺少 ModuleId，无法回读侧栏图标与页面关联字段。',
      };
    }

    // 旧后端忽略 IconClass。先回读再补齐，重跑创建时保留已有图标；显式改图标走 UpdateModule。
    const current = await this.getModule(moduleId, this.readbackOptions(`回读菜单图标 ${moduleId}`));
    if (current.Code !== 1 || !current.Data || typeof current.Data !== 'object') {
      return { Code: 0, Data: { ModuleId: moduleId, CreateResponse: result.Data }, Msg: '菜单已创建，但侧栏图标回读失败。' };
    }
    const savedModule = current.Data as Record<string, unknown>;
    const savedIconClass = String(savedModule.IconClass || '');
    const preserveExistingIcon = responseData.Skipped === true && Boolean(savedIconClass.trim());
    const iconPatch = !preserveExistingIcon && savedIconClass !== desiredIconClass
      ? { IconClass: desiredIconClass } : {};
    // 创建入口的旧参数未覆盖这三列，复用同一个有白名单及回读的增量更新入口。
    const toolbarPatch: Record<string, number> = {};
    for (const field of ['HideFormFieldSearch', 'HideFormRecordSearch', 'HideFormRecordCount'] as const) {
      const value = data[field];
      if (value !== undefined && Number(savedModule[field] ?? 0) !== value) toolbarPatch[field] = value;
    }
    if (!hasMicroServiceBinding && !hasWorkflowBinding && !Object.keys(iconPatch).length && !Object.keys(toolbarPatch).length) {
      return { ...result, Data: { ...responseData, IconClass: savedIconClass, IconClassVerified: true } };
    }

    const bindingPatch: Record<string, unknown> = hasWorkflowBinding ? {
      ModuleId: moduleId,
      OpenType: 'WorkFlow',
      DiyTableId: data.DiyTableId,
      FlowDesignId: data.FlowDesignId,
    } : hasMicroServiceBinding ? {
      ModuleId: moduleId,
      IsMicroiService: 1,
      OpenType: data.OpenType || 'MicroService',
      ComponentName: data.ComponentName || 'MicroService',
      ComponentPath: data.ComponentPath || '/micro-app/host',
      Url: data.Url,
      MicroServiceId: data.MicroServiceId,
      MicroServicePageId: data.MicroServicePageId,
      MicroServiceRoutePath: data.MicroServiceRoutePath,
    } : { ModuleId: moduleId };
    Object.assign(bindingPatch, iconPatch, toolbarPatch);
    const bindingResult = await this.updateModule(bindingPatch);
    if (bindingResult.Code !== 1) {
      return {
        Code: 0,
        Data: {
          ModuleId: moduleId,
          CreateResponse: result.Data,
          BindingResponse: bindingResult.Data,
        },
        Msg: `菜单基础记录已创建，但附加配置写入或回读失败：${bindingResult.Msg || '未知错误'}`,
      };
    }
    return {
      ...result,
      Data: {
        ...responseData,
        IconClass: preserveExistingIcon ? savedIconClass : desiredIconClass,
        IconClassVerified: true,
        ...(hasWorkflowBinding ? { WorkflowBindingVerified: true } : hasMicroServiceBinding ? { MicroServiceBindingVerified: true } : {}),
        BindingVerification: bindingResult.Data,
      },
    };
  }

  async setRolePermission(roleId: string, menuIds: string[]): Promise<ApiResponse> {
    return this.post(API.SET_ROLE_PERMISSION, {
      OsClient: this.config.osClient,
      RoleId: roleId,
      MenuIds: menuIds,
    });
  }

  async listRoles(keyword?: string): Promise<ApiResponse> {
    return this.post(API.LIST_ROLES, {
      OsClient: this.config.osClient,
      ...(keyword ? { Keyword: keyword } : {}),
    });
  }

  async saveRole(data: Record<string, unknown>): Promise<ApiResponse> {
    return this.post(API.SAVE_ROLE, {
      OsClient: this.config.osClient,
      ...data,
    });
  }

  async listModules(keyword?: string): Promise<ApiResponse> {
    return this.post(API.LIST_MODULES, {
      OsClient: this.config.osClient,
      ...(keyword ? { Keyword: keyword } : {}),
    });
  }

  async getModule(moduleId: string, options: RequestOptions = {}): Promise<ApiResponse> {
    return this.post(API.GET_MODULE, {
      OsClient: this.config.osClient,
      ModuleId: moduleId,
    }, options);
  }

  async updateModule(data: Record<string, unknown>): Promise<ApiResponse> {
    const payload: Record<string, unknown> = {
      OsClient: this.config.osClient,
      ...data,
    };
    const moduleId = String(payload.ModuleId || payload.Id || '');
    const operation = `更新菜单模块 ${moduleId || payload.Name || ''}`.trim();
    assertPayloadSourceIntegrity(payload, operation);
    const verify = async (): Promise<{ matched: boolean; mismatches: string[]; response?: ApiResponse }> => {
      if (!moduleId) return { matched: false, mismatches: ['ModuleId'] };
      try {
        const response = await this.getModule(
          moduleId,
          this.readbackOptions(`回读菜单模块 ${moduleId}`),
        );
        if (response.Code !== 1 || !response.Data || typeof response.Data !== 'object') {
          return { matched: false, mismatches: ['回读失败'], response };
        }
        const comparison = modulePatchMatches(payload, response.Data as Record<string, unknown>);
        return { ...comparison, response };
      } catch {
        return { matched: false, mismatches: ['回读请求异常'] };
      }
    };

    try {
      const result = await this.post(API.UPDATE_MODULE, payload, {
        timeoutMs: this.writeRequestTimeoutMs,
        operationName: operation,
      });
      if (result.Code !== 1) return result;
      const verification = await verify();
      if (!verification.matched) {
        return {
          Code: 0,
          Data: {
            ModuleId: moduleId,
            Mismatches: verification.mismatches,
            UpdateResponse: result.Data,
          },
          Msg: `${operation} 接口返回成功，但远端回读不一致：${verification.mismatches.join(', ')}`,
        };
      }
      return {
        ...result,
        Data: {
          ...(result.Data && typeof result.Data === 'object' ? result.Data as Record<string, unknown> : {}),
          Verified: true,
          Verification: 'readback',
        },
      };
    } catch (error) {
      if (!this.isUncertainWriteError(error)) throw error;
      let lastMismatches: string[] = [];
      const verification = await this.pollReadback(
        async () => {
          const readback = await verify();
          lastMismatches = readback.mismatches;
          return {
            Code: readback.response?.Code ?? (readback.matched ? 1 : 0),
            Data: readback,
            Msg: readback.response?.Msg || '',
          };
        },
        (readback) => readback.matched,
      );
      if (verification.matched) {
        return this.recoveredWriteResult(operation, error, {
          ModuleId: moduleId,
          Verified: true,
        });
      }
      throw this.uncertainWriteFailure(
        operation,
        error,
        lastMismatches.length ? `字段不一致：${lastMismatches.join(', ')}` : verification.lastError,
      );
    }
  }

  async listDataSources(keyword?: string): Promise<ApiResponse> {
    return this.post(API.LIST_DATA_SOURCES, {
      OsClient: this.config.osClient,
      ...(keyword ? { Keyword: keyword } : {}),
    });
  }

  async saveDataSource(data: Record<string, unknown>): Promise<ApiResponse> {
    return this.post(API.SAVE_DATA_SOURCE, {
      OsClient: this.config.osClient,
      ...data,
    });
  }

  async runDataSource(dataSourceKey: string, params?: Record<string, unknown>): Promise<ApiResponse> {
    return this.post(API.RUN_DATA_SOURCE, {
      OsClient: this.config.osClient,
      DataSourceKey: dataSourceKey,
      ...(params || {}),
    });
  }

  async listPrintTemplates(keyword?: string): Promise<ApiResponse> {
    return this.post(API.LIST_PRINT_TEMPLATES, {
      OsClient: this.config.osClient,
      ...(keyword ? { Keyword: keyword } : {}),
    });
  }

  async savePrintTemplate(data: Record<string, unknown>): Promise<ApiResponse> {
    return this.post(API.SAVE_PRINT_TEMPLATE, {
      OsClient: this.config.osClient,
      ...data,
    });
  }

  async saveWorkflowPackage(data: Record<string, unknown>): Promise<ApiResponse> {
    return this.post(API.SAVE_WORKFLOW_PACKAGE, {
      OsClient: this.config.osClient,
      ...data,
    });
  }

  async saveJob(data: Record<string, unknown>): Promise<ApiResponse> {
    return this.post(API.SAVE_JOB, {
      OsClient: this.config.osClient,
      ...data,
    });
  }

  async listDatabaseBackupTenants(): Promise<ApiResponse> {
    return this.post(API.LIST_DATABASE_BACKUP_TENANTS, {
      OsClient: this.config.osClient,
    });
  }

  async runDatabaseBackup(options: {
    tenantOsClients?: string[];
    retainCount?: number;
    idempotencyKey: string;
  }): Promise<ApiResponse> {
    if (!/^[A-Za-z0-9:._-]{8,128}$/.test(options?.idempotencyKey || '')) {
      throw new Error('database backup idempotencyKey is required (8-128 safe characters) and must be reused for uncertain retries');
    }
    return this.post(API.RUN_DATABASE_BACKUP, {
      OsClient: this.config.osClient,
      ConfirmExecution: 'DATABASE_BACKUP',
      RetainCount: options.retainCount ?? 7,
      ...(options.tenantOsClients === undefined
        ? {}
        : { TenantOsClients: options.tenantOsClients }),
      IdempotencyKey: options.idempotencyKey,
    });
  }

  async runBackgroundApiEngine(data: {
    apiEngineKey: string;
    title: string;
    param: Record<string, unknown>;
    options?: Record<string, unknown>;
  }): Promise<ApiResponse> {
    return this.post(API.RUN_BACKGROUND_API_ENGINE, {
      OsClient: this.config.osClient,
      Action: 'RunApiEngine',
      TargetApiEngineKey: data.apiEngineKey,
      Title: data.title,
      Param: data.param,
      Options: data.options || {},
    }, {
      timeoutMs: this.writeRequestTimeoutMs,
      operationName: `queue background API engine ${data.apiEngineKey}`,
    });
  }

  async validateLowCodeSystem(manifest: Record<string, unknown>): Promise<ApiResponse> {
    return this.post(API.VALIDATE_LOW_CODE_SYSTEM, {
      OsClient: this.config.osClient,
      Manifest: manifest,
    });
  }

  async writeAuditLog(action: string, target: string, content: string): Promise<ApiResponse> {
    return this.post(API.WRITE_MCP_AUDIT_LOG, {
      OsClient: this.config.osClient,
      // 所有工具共享发送前审计边界，不能依赖客户旧版日志队列的弱正则。
      Action: sanitizeAuditContent(action, 2048),
      Target: sanitizeAuditContent(target, 2048),
      Content: sanitizeAuditContent(content),
    });
  }

  async queryMongodbLogs(query: MongodbLogQuery = {}): Promise<ApiResponse> {
    return this.post(API.QUERY_MONGODB_LOGS, {
      OsClient: this.config.osClient,
      Keyword: query.keyword,
      Type: query.type,
      Level: query.level,
      SearchMonth: query.searchMonth,
      PageIndex: query.pageIndex || 1,
      PageSize: query.pageSize || 20,
    });
  }

  async writeMongodbLog(log: MongodbLogWrite): Promise<ApiResponse> {
    return this.post(API.WRITE_MONGODB_LOG, {
      OsClient: this.config.osClient,
      Type: log.type || 'MCP',
      Title: log.title,
      Content: log.content,
      Level: log.level || 1,
      Api: log.api || 'microi.mcp',
      Param: log.param || '',
      Remark: log.remark || '',
      OtherInfo: log.otherInfo || '',
      Timer: log.timer,
      Result: log.result || '',
      AppId: log.appId || 'microi.mcp',
    });
  }

  async querySystemObservability(query: SystemObservabilityQuery): Promise<ApiResponse> {
    // 池故障时 Managed 引擎查找和普通 MCP 鉴权也会阻塞，走同一 DiyToken 的可信应急协议。
    if (query.Action === 'DatabasePools' || query.Action === 'DatabasePoolRecovery') {
      return this.post('/api/Diagnostics/database-pools', { ...query, OsClient: this.config.osClient }, {
        allowNativeFallback: false, timeoutMs: 30000,
      });
    }
    return this.executeEngine('mci-system-observability-query', query);
  }

  async manageSystemObservability(command: SystemObservabilityManage): Promise<ApiResponse> {
    if (command.Action === 'ResetDatabasePools') {
      // 传输结果不确定时只能用同一 OperationId 回读，禁止自动换传输重放管理请求。
      return this.post('/api/Diagnostics/database-pools', { ...command, OsClient: this.config.osClient }, {
        allowNativeFallback: false, timeoutMs: 30000,
      });
    }
    return this.executeEngine('mci-system-observability-action', command);
  }

  async getRedisStatistics(database?: number, connectionId?: string): Promise<ApiResponse> {
    return this.post(API.REDIS_STATISTICS, {
      Action: 'RedisStatistics',
      Mode: connectionId ? 'saved' : 'tenant',
      ConnectionId: connectionId || '',
      ...(database === undefined ? {} : { Database: database }),
    });
  }

  async getRedisKeys(pattern = '*', database?: number, pageSize = 100, cursor?: string, connectionId?: string): Promise<ApiResponse> {
    return this.post(API.REDIS_KEYS, {
      Action: 'Keys',
      Mode: connectionId ? 'saved' : 'tenant',
      ConnectionId: connectionId || '',
      ...(database === undefined ? {} : { Database: database }),
      Pattern: pattern,
      PageSize: pageSize,
      Cursor: cursor || '',
    });
  }

  async getRedisKey(key: string, database?: number, pageIndex = 1, pageSize = 500, connectionId?: string): Promise<ApiResponse> {
    return this.post(API.REDIS_KEY, {
      Action: 'Key',
      Mode: connectionId ? 'saved' : 'tenant',
      ConnectionId: connectionId || '',
      ...(database === undefined ? {} : { Database: database }),
      Key: key,
      PageIndex: pageIndex,
      PageSize: pageSize,
    });
  }

  async deleteRedisKeys(keys: string[], database?: number, connectionId?: string, expectedValue?: string): Promise<ApiResponse> {
    const protectedDelete = expectedValue !== undefined;
    if (protectedDelete && (typeof expectedValue !== 'string' || keys.length !== 1)) {
      throw new Error('expectedValue requires exactly one Redis key and a string comparison value.');
    }
    // 独立动作使旧Managed/后端明确拒绝，不把未知保护字段交给旧DeleteKeys而静默无条件删除。
    // 禁止回退旧HTTP删除地址，因为旧路由会强制把Action改写为DeleteKeys。
    const result = await this.post(API.REDIS_DELETE_KEYS, {
      Action: protectedDelete ? 'CompareDeleteString' : 'DeleteKeys',
      Mode: connectionId ? 'saved' : 'tenant',
      ConnectionId: connectionId || '',
      ...(database === undefined ? {} : { Database: database }),
      Keys: keys,
      ...(protectedDelete ? { ExpectedValue: expectedValue } : {}),
    }, protectedDelete ? { allowNativeFallback: false } : undefined);
    if (protectedDelete && result.Code === 1 && (result.Data as { Protocol?: unknown } | undefined)?.Protocol !== 'RedisCompareDeleteString/1') {
      throw new Error('Server did not confirm atomic compare-delete support. Do not retry as an unconditional delete.');
    }
    return result;
  }

  async replaceRedisValue(key: string, dataType: string, value: string, database?: number, ttlSeconds?: number, connectionId?: string): Promise<ApiResponse> {
    return this.post(API.REDIS_REPLACE_VALUE, {
      Action: 'ReplaceValue',
      Mode: connectionId ? 'saved' : 'tenant',
      ConnectionId: connectionId || '',
      ...(database === undefined ? {} : { Database: database }),
      Key: key,
      DataType: dataType,
      Value: value,
      ...(ttlSeconds === undefined ? {} : { TtlSeconds: ttlSeconds }),
    });
  }

  async renameRedisKey(key: string, newKey: string, database?: number, connectionId?: string): Promise<ApiResponse> {
    return this.post(API.REDIS_RENAME_KEY, {
      Action: 'RenameKey',
      Mode: connectionId ? 'saved' : 'tenant',
      ConnectionId: connectionId || '',
      ...(database === undefined ? {} : { Database: database }),
      Key: key,
      NewKey: newKey,
    });
  }

  async setRedisTtl(key: string, ttlSeconds: number, database?: number, connectionId?: string): Promise<ApiResponse> {
    return this.post(API.REDIS_SET_TTL, {
      Action: 'SetTtl',
      Mode: connectionId ? 'saved' : 'tenant',
      ConnectionId: connectionId || '',
      ...(database === undefined ? {} : { Database: database }),
      Key: key,
      TtlSeconds: ttlSeconds,
    });
  }

  // ---------- 界面引擎 API 方法 ----------

  async getPageEngineList(keyword?: string): Promise<ApiResponse> {
    return this.post(API.GET_PAGE_ENGINE_LIST, {
      OsClient: this.config.osClient,
      ...(keyword ? { Keyword: keyword } : {}),
    });
  }

  async getPageEngineDetail(pageId: string): Promise<ApiResponse> {
    return this.post(API.GET_PAGE_ENGINE_DETAIL, {
      OsClient: this.config.osClient,
      PageId: pageId,
    });
  }

  async savePageEngine(data: {
    PageId?: string; Title: string; Number?: string;
    Desc?: string; JsonStr: string; RoutePath?: string; ComponentPath?: string;
    ExpectedCurrentHash?: string; ChangeSummary?: string;
  }): Promise<ApiResponse> {
    return this.post(API.SAVE_PAGE_ENGINE, {
      OsClient: this.config.osClient,
      ...data,
    });
  }

  async listBackgroundTasks(): Promise<ApiResponse> {
    return this.post(API.LIST_BACKGROUND_TASKS, {
      OsClient: this.config.osClient,
      Action: 'List',
    }, {
      timeoutMs: this.requestTimeoutMs,
      operationName: 'list background tasks',
    });
  }

  async cancelBackgroundTask(taskId: string): Promise<ApiResponse> {
    return this.post(API.CANCEL_BACKGROUND_TASK, {
      OsClient: this.config.osClient,
      Action: 'Cancel',
      Id: taskId,
    }, {
      timeoutMs: this.writeRequestTimeoutMs,
      operationName: 'cancel background task',
    });
  }

  async listPageEngineHistory(pageId: string, pageIndex = 1, pageSize = 50): Promise<ApiResponse> {
    return this.post(API.LIST_PAGE_ENGINE_HISTORY, {
      OsClient: this.config.osClient,
      PageId: pageId,
      PageIndex: pageIndex,
      PageSize: pageSize,
    });
  }

  async getPageEngineHistory(pageId: string, historyId: string): Promise<ApiResponse> {
    return this.post(API.GET_PAGE_ENGINE_HISTORY, {
      OsClient: this.config.osClient,
      PageId: pageId,
      HistoryId: historyId,
    });
  }

  async comparePageEngineVersions(pageId: string, leftHistoryId?: string, rightHistoryId?: string): Promise<ApiResponse> {
    return this.post(API.COMPARE_PAGE_ENGINE_VERSIONS, {
      OsClient: this.config.osClient,
      PageId: pageId,
      ...(leftHistoryId ? { LeftHistoryId: leftHistoryId } : {}),
      ...(rightHistoryId ? { RightHistoryId: rightHistoryId } : {}),
    });
  }

  async exportPageEngine(pageId: string): Promise<ApiResponse> {
    return this.post(API.EXPORT_PAGE_ENGINE, {
      OsClient: this.config.osClient,
      PageId: pageId,
    });
  }

  async rollbackPageEngine(data: {
    PageId: string;
    HistoryId: string;
    ExpectedCurrentHash: string;
    ChangeSummary?: string;
  }): Promise<ApiResponse> {
    return this.post(API.ROLLBACK_PAGE_ENGINE, {
      OsClient: this.config.osClient,
      ...data,
    });
  }

  // ---------- 业务架构蓝图（System Blueprint） ----------

  async listBlueprints(keyword?: string): Promise<ApiResponse> {
    return this.post(API.LIST_BLUEPRINTS, {
      OsClient: this.config.osClient,
      ...(keyword ? { Keyword: keyword } : {}),
    });
  }

  async getBlueprint(blueprintId: string): Promise<ApiResponse> {
    return this.post(API.GET_BLUEPRINT, {
      OsClient: this.config.osClient,
      BlueprintId: blueprintId,
    });
  }

  async listBlueprintHistory(blueprintId: string, pageIndex = 1, pageSize = 50): Promise<ApiResponse> {
    return this.post(API.LIST_BLUEPRINT_HISTORY, {
      OsClient: this.config.osClient,
      BlueprintId: blueprintId,
      PageIndex: pageIndex,
      PageSize: pageSize,
    });
  }

  async getBlueprintHistory(blueprintId: string, historyId: string): Promise<ApiResponse> {
    return this.post(API.GET_BLUEPRINT_HISTORY, {
      OsClient: this.config.osClient,
      BlueprintId: blueprintId,
      HistoryId: historyId,
    });
  }

  async compareBlueprintVersions(
    blueprintId: string,
    leftHistoryId?: string,
    rightHistoryId?: string,
  ): Promise<ApiResponse> {
    return this.post(API.COMPARE_BLUEPRINT_VERSIONS, {
      OsClient: this.config.osClient,
      BlueprintId: blueprintId,
      ...(leftHistoryId ? { LeftHistoryId: leftHistoryId } : {}),
      ...(rightHistoryId ? { RightHistoryId: rightHistoryId } : {}),
    });
  }

  async exportBlueprint(blueprintId: string): Promise<ApiResponse> {
    return this.post(API.EXPORT_BLUEPRINT, {
      OsClient: this.config.osClient,
      BlueprintId: blueprintId,
    });
  }

  async saveBlueprint(data: Record<string, unknown>): Promise<ApiResponse> {
    return this.post(API.SAVE_BLUEPRINT, {
      OsClient: this.config.osClient,
      ...data,
    });
  }

  async rollbackBlueprint(data: {
    BlueprintId: string;
    HistoryId: string;
    ExpectedCurrentHash: string;
    NewVersion?: string;
    ChangeSummary?: string;
  }): Promise<ApiResponse> {
    return this.post(API.ROLLBACK_BLUEPRINT, {
      OsClient: this.config.osClient,
      ...data,
    });
  }

  async deleteBlueprint(blueprintId: string): Promise<ApiResponse> {
    return this.post(API.DELETE_BLUEPRINT, {
      OsClient: this.config.osClient,
      BlueprintId: blueprintId,
    });
  }

  async validateBlueprint(blueprintId: string): Promise<ApiResponse> {
    return this.post(API.VALIDATE_BLUEPRINT, {
      OsClient: this.config.osClient,
      BlueprintId: blueprintId,
    });
  }

  destroy(): void {
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = undefined;
    }
  }
}
