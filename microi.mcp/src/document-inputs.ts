import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  OcrImageOptions,
  OcrRecognizeRequest,
  OcrRecognizeResult,
  OcrVideoOptions,
  TranslateFileRequest,
  TranslateFileResult,
} from './microi-client.js';

const OCR_MAX_FILE_BYTES = 100 * 1024 * 1024;
export const OCR_MAX_BASE64_CHARACTERS = Math.ceil(OCR_MAX_FILE_BYTES / 3) * 4 + 512;
const OCR_ALLOWED_EXTENSIONS = new Set([
  '.pdf', '.png', '.jpg', '.jpeg', '.gif', '.bmp', '.tif', '.tiff', '.webp',
  '.mp4', '.mov', '.mkv', '.webm', '.avi', '.flv', '.ts',
]);

export interface PreparedMcpOcrInput {
  request: OcrRecognizeRequest;
  byteLength: number;
  sha256: string;
  auditFileName: string;
}

function normalizeOcrFileName(value: unknown): string | undefined {
  const trimmed = String(value || '').trim();
  if (!trimmed) return undefined;
  if (trimmed.includes('\0')) throw new Error('fileName 不能包含空字符。');
  const fileName = path.basename(trimmed);
  if (!fileName || fileName === '.' || fileName === '..') throw new Error('fileName 无效。');
  if (fileName.length > 255) throw new Error('fileName 不能超过 255 个字符。');
  const extension = path.extname(fileName).toLowerCase();
  if (extension && !OCR_ALLOWED_EXTENSIONS.has(extension)) {
    throw new Error('OCR 仅支持 PDF、PNG、JPEG、GIF、BMP、TIFF 或 WebP 文件。');
  }
  return fileName;
}

function decodeMcpOcrBase64(value: string): Buffer {
  const trimmed = value.trim();
  const commaIndex = /^data:[^;,]+;base64,/iu.test(trimmed) ? trimmed.indexOf(',') : -1;
  const normalized = (commaIndex >= 0 ? trimmed.slice(commaIndex + 1) : trimmed).replace(/\s/gu, '');
  if (!normalized) throw new Error('fileByteBase64 不能为空。');
  if (normalized.length > OCR_MAX_BASE64_CHARACTERS) throw new Error('OCR 文件超过 MCP 100 MB 硬上限。');
  if (normalized.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/u.test(normalized)) {
    throw new Error('fileByteBase64 不是有效的 Base64 内容。');
  }
  const bytes = Buffer.from(normalized, 'base64');
  if (bytes.toString('base64').replace(/=+$/u, '') !== normalized.replace(/=+$/u, '')) {
    throw new Error('fileByteBase64 不是规范的 Base64 内容。');
  }
  if (bytes.length === 0 || bytes.length > OCR_MAX_FILE_BYTES) {
    throw new Error('OCR 文件必须大于 0 字节且不超过 MCP 100 MB 硬上限。');
  }
  return bytes;
}

export function prepareMcpOcrInput(input: {
  filePath?: string;
  fileByteBase64?: string;
  fileName?: string;
  useDocOrientationClassify?: boolean;
  useDocUnwarping?: boolean;
  useTextlineOrientation?: boolean;
  textRecScoreThresh?: number;
  returnWordBox?: boolean;
  rasterizePdf?: boolean;
  pdfRotation?: 0 | 90 | 180 | 270;
  imagePreprocess?: OcrImageOptions;
  video?: OcrVideoOptions;
}): PreparedMcpOcrInput {
  const hasPath = Boolean(input.filePath?.trim());
  const hasBase64 = Boolean(input.fileByteBase64?.trim());
  const hasStoredFile = Boolean(input.video?.File);
  const hasStream = Boolean(input.video?.SourceKey?.trim());
  if ([hasPath, hasBase64, hasStoredFile, hasStream].filter(Boolean).length !== 1) {
    throw new Error('filePath、fileByteBase64、video.File 与 video.SourceKey 必须且只能提供一个。');
  }

  let bytes: Buffer;
  let fileName = normalizeOcrFileName(input.fileName);
  if (hasPath) {
    const requestedPath = String(input.filePath).trim();
    if (!path.isAbsolute(requestedPath)) throw new Error('filePath 必须是绝对路径。');
    const stat = fs.lstatSync(requestedPath);
    if (stat.isSymbolicLink()) throw new Error('filePath 不能是符号链接。');
    if (!stat.isFile()) throw new Error('filePath 必须指向普通文件。');
    if (stat.size <= 0 || stat.size > OCR_MAX_FILE_BYTES) {
      throw new Error('OCR 文件必须大于 0 字节且不超过 MCP 100 MB 硬上限。');
    }
    const localFileName = normalizeOcrFileName(path.basename(requestedPath));
    if (!localFileName || !path.extname(localFileName)) throw new Error('本地 OCR 文件必须使用受支持的扩展名。');
    fileName = fileName || localFileName;
    bytes = fs.readFileSync(requestedPath);
    if (bytes.length !== stat.size) throw new Error('OCR 文件在读取期间发生变化，请重试。');
  } else if (hasBase64) {
    bytes = decodeMcpOcrBase64(String(input.fileByteBase64));
  } else {
    bytes = Buffer.alloc(0);
  }
  const videoExtensions = new Set(['.mp4', '.mov', '.mkv', '.webm', '.avi', '.flv', '.ts']);
  if (fileName && videoExtensions.has(path.extname(fileName).toLowerCase()) && !input.video) {
    throw new Error('视频文件必须显式提供 video 采样选项。');
  }
  const video = input.video ? normalizeMcpOcrVideo(input.video) : undefined;
  if (video && (input.rasterizePdf === true || input.pdfRotation !== undefined)) {
    throw new Error('视频不能使用 PDF 栅格化或旋转选项。');
  }

  // 新模式仅显式开启；在审计/发送前拒绝互斥组合，服务端仍独立复核文件与租户预算。
  if (input.rasterizePdf !== undefined && typeof input.rasterizePdf !== 'boolean') throw new Error('rasterizePdf 必须是布尔值。');
  if (input.pdfRotation !== undefined && (input.rasterizePdf !== true || ![0, 90, 180, 270].includes(input.pdfRotation))) {
    throw new Error('pdfRotation 仅用于 rasterizePdf=true，且只能为 0/90/180/270。');
  }
  if (input.rasterizePdf === true) {
    if (bytes.subarray(0, 5).toString('ascii') !== '%PDF-') throw new Error('rasterizePdf 仅适用于 PDF。');
    if (input.useDocOrientationClassify === true || input.useDocUnwarping === true) {
      throw new Error('PDF 分片须关闭自动旋转和展开，请使用 pdfRotation。');
    }
  }
  const image = input.imagePreprocess;
  if (image) {
    if (video || input.rasterizePdf === true || input.pdfRotation !== undefined
        || input.useDocOrientationClassify === true || input.useDocUnwarping === true) {
      throw new Error('imagePreprocess 不能组合视频、PDF、自动文档旋转或展平。');
    }
    if (!image.Crop && image.Rotation === undefined && image.UpscaleSmallText !== true) {
      throw new Error('imagePreprocess 需要裁剪、明确方向或开启小字放大。');
    }
    const png = bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
    const jpeg = bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'));
    if ((!png && !jpeg) || bytes.length > 8 * 1024 * 1024) {
      throw new Error('imagePreprocess 仅支持 8 MiB 内的 PNG 或 JPEG。');
    }
  }

  return {
    request: {
      ...(hasPath || hasBase64 ? { FileByteBase64: bytes.toString('base64') } : {}),
      FileName: fileName,
      UseDocOrientationClassify: input.useDocOrientationClassify,
      UseDocUnwarping: input.useDocUnwarping,
      UseTextlineOrientation: input.useTextlineOrientation,
      TextRecScoreThresh: input.textRecScoreThresh,
      ReturnWordBox: input.returnWordBox,
      ...(input.rasterizePdf !== undefined ? { RasterizePdf: input.rasterizePdf } : {}),
      ...(input.pdfRotation !== undefined ? { PdfRotation: input.pdfRotation } : {}),
      ...(image ? { ImagePreprocess: image } : {}),
      ...(video ? { Video: video } : {}),
    },
    byteLength: bytes.length,
    sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
    auditFileName: fileName || '(unnamed OCR input)',
  };
}

function normalizeMcpOcrVideo(video: OcrVideoOptions): OcrVideoOptions {
  const maximum = video.MaxFrames ?? 6;
  const interval = video.IntervalSeconds ?? 5;
  const start = video.StartSeconds ?? 0;
  if (!Number.isInteger(maximum) || maximum < 1 || maximum > 12
      || !Number.isFinite(interval) || interval < 1 || interval > 60
      || !Number.isFinite(start) || start < 0 || start > 86400) {
    throw new Error('视频最多 12 帧，间隔为 1 到 60 秒，起点必须有效。');
  }
  const times = video.TimesSeconds;
  const frames = video.FrameIndices;
  if (times?.length && frames?.length) throw new Error('视频时间点与帧号不能混用。');
  if (times?.length && (times.length > maximum || times.some(value => !Number.isFinite(value) || value < 0 || value > 86400)
      || new Set(times).size !== times.length)) throw new Error('视频时间点必须唯一且不超过 MaxFrames。');
  if (frames?.length && (frames.length > maximum || frames.some(value => !Number.isInteger(value) || value < 0 || value > 18000)
      || new Set(frames).size !== frames.length)) throw new Error('视频帧号必须唯一、零基且在 0 到 18000 之间。');
  if ((times?.length || frames?.length) && (start !== 0 || video.EndSeconds !== undefined)) {
    throw new Error('显式时间/帧列表不能与起止区间混用。');
  }
  if (video.SourceKey && (times?.length || frames?.length || start !== 0)) {
    throw new Error('实时流不支持历史时间点或帧号。');
  }
  if (!times?.length && !frames?.length) {
    const end = video.EndSeconds ?? start + (maximum - 1) * interval;
    if (!Number.isFinite(end) || end < start || end - start > 60 || Math.floor((end - start) / interval) + 1 > maximum) {
      throw new Error('视频区间不能超过 60 秒，采样数量不能超过 MaxFrames。');
    }
  }
  // 逐字段构造白名单，直接调用准备函数也不能夹带来源地址、身份或服务配置。
  return {
    ...(times ? { TimesSeconds: [...times] } : {}),
    ...(frames ? { FrameIndices: [...frames] } : {}),
    ...(video.StartSeconds !== undefined ? { StartSeconds: start } : {}),
    ...(video.EndSeconds !== undefined ? { EndSeconds: video.EndSeconds } : {}),
    ...(video.IntervalSeconds !== undefined ? { IntervalSeconds: interval } : {}),
    MaxFrames: maximum,
    ...(video.SourceKey ? { SourceKey: video.SourceKey } : {}),
    ...(video.File ? { File: {
      FilePathName: video.File.FilePathName,
      ResourceKind: video.File.ResourceKind,
      ResourceId: video.File.ResourceId,
      FormEngineKey: video.File.FormEngineKey,
      FormDataId: video.File.FormDataId,
      FieldId: video.File.FieldId,
      SysMenuId: video.File.SysMenuId,
    } } : {}),
    ...(video.SkipDuplicateFrames !== undefined ? { SkipDuplicateFrames: video.SkipDuplicateFrames } : {}),
  };
}

export function buildMcpOcrResult(
  value: OcrRecognizeResult | null | undefined,
  options: { includePages?: boolean; includeRegions?: boolean; maxTextChars?: number } = {},
): OcrRecognizeResult | null {
  if (!value) return null;
  if (value.TaskId && value.Status && !value.Provider) {
    return { TaskId: value.TaskId, Status: value.Status, RequestId: value.RequestId,
      Persisted: value.Persisted, Completed: value.Completed };
  }
  const maxTextChars = Math.max(1_000, Math.min(200_000, options.maxTextChars || 100_000));
  const sourceText = String(value.Text || '');
  const result: OcrRecognizeResult = {
    Provider: value.Provider,
    TraceId: value.TraceId,
    FileName: value.FileName,
    FileType: value.FileType,
    Text: sourceText.slice(0, maxTextChars),
    AverageConfidence: value.AverageConfidence,
    PageCount: value.PageCount,
    ElapsedMilliseconds: value.ElapsedMilliseconds,
    TextTruncated: sourceText.length > maxTextChars,
    ...(value.ImageTransform ? { ImageTransform: value.ImageTransform } : {}),
    ...(value.Frames ? {
      SampledFrameCount: value.SampledFrameCount,
      RecognizedFrameCount: value.RecognizedFrameCount,
      VideoDurationSeconds: value.VideoDurationSeconds,
    } : {}),
  };
  if (value.Frames) {
    let remainingFrameCharacters = maxTextChars;
    result.Frames = value.Frames.slice(0, 12).map(frame => {
      const text = String(frame.Text || '');
      const visible = text.slice(0, remainingFrameCharacters);
      remainingFrameCharacters -= visible.length;
      if (visible.length < text.length) result.TextTruncated = true;
      return {
        SampleIndex: frame.SampleIndex, FrameIndex: frame.FrameIndex,
        RequestedTimeSeconds: frame.RequestedTimeSeconds, TimestampSeconds: frame.TimestampSeconds,
        TimestampKind: frame.TimestampKind, SkippedDuplicate: frame.SkippedDuplicate,
        Width: frame.Width, Height: frame.Height,
        DuplicateOfSampleIndex: frame.DuplicateOfSampleIndex, Text: visible,
        ...(options.includeRegions ? { Regions: frame.Regions || [] } : {}),
      };
    });
  }
  if (!options.includePages) return result;

  let remainingPageCharacters = maxTextChars;
  result.Pages = (value.Pages || []).map(page => {
    const pageText = String(page.Text || '');
    const visibleText = pageText.slice(0, remainingPageCharacters);
    remainingPageCharacters = Math.max(0, remainingPageCharacters - visibleText.length);
    if (visibleText.length < pageText.length) result.TextTruncated = true;
    return {
      PageIndex: page.PageIndex,
      Text: visibleText,
      AverageConfidence: page.AverageConfidence,
      ...(options.includeRegions ? { Regions: page.Regions || [] } : {}),
    };
  });
  return result;
}

const TRANSLATE_MAX_FILE_BYTES = 20 * 1024 * 1024;
const TRANSLATE_MAX_RESULT_BYTES = 25 * 1024 * 1024;
export const TRANSLATE_INLINE_RESULT_BYTES = 2 * 1024 * 1024;
export const TRANSLATE_MAX_BASE64_CHARACTERS = Math.ceil(TRANSLATE_MAX_FILE_BYTES / 3) * 4 + 512;
const TRANSLATE_ALLOWED_EXTENSIONS = new Set([
  '.txt', '.html', '.htm', '.odt', '.odp', '.docx', '.pptx', '.xlsx', '.epub', '.pdf',
]);

export interface PreparedMcpTranslateFileInput {
  request: TranslateFileRequest;
  byteLength: number;
  sha256: string;
  auditFileName: string;
}

function normalizeTranslateFileName(value: unknown): string {
  const trimmed = String(value || '').trim();
  if (!trimmed || trimmed.includes('\0')) throw new Error('fileName 无效。');
  const fileName = path.basename(trimmed);
  if (!fileName || fileName === '.' || fileName === '..' || fileName.length > 255) {
    throw new Error('fileName 无效或超过 255 个字符。');
  }
  if (!TRANSLATE_ALLOWED_EXTENSIONS.has(path.extname(fileName).toLowerCase())) {
    throw new Error('文件翻译仅支持 TXT、HTML、ODT、ODP、DOCX、PPTX、XLSX、EPUB 或 PDF。');
  }
  return fileName;
}

function decodeTranslateBase64(value: string): Buffer {
  const trimmed = value.trim();
  const commaIndex = /^data:[^;,]+;base64,/iu.test(trimmed) ? trimmed.indexOf(',') : -1;
  const normalized = (commaIndex >= 0 ? trimmed.slice(commaIndex + 1) : trimmed).replace(/\s/gu, '');
  if (!normalized || normalized.length > TRANSLATE_MAX_BASE64_CHARACTERS) {
    throw new Error('翻译文件必须大于 0 字节且不超过 20 MB。');
  }
  if (normalized.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/u.test(normalized)) {
    throw new Error('fileByteBase64 不是有效的 Base64 内容。');
  }
  const bytes = Buffer.from(normalized, 'base64');
  if (bytes.length === 0 || bytes.length > TRANSLATE_MAX_FILE_BYTES
      || bytes.toString('base64').replace(/=+$/u, '') !== normalized.replace(/=+$/u, '')) {
    throw new Error('fileByteBase64 无效或超过 20 MB。');
  }
  return bytes;
}

export function prepareMcpTranslateFileInput(input: {
  filePath?: string;
  fileByteBase64?: string;
  fileName?: string;
  fromLang?: string;
  targetLang: string;
}): PreparedMcpTranslateFileInput {
  const hasPath = Boolean(input.filePath?.trim());
  const hasBase64 = Boolean(input.fileByteBase64?.trim());
  if (hasPath === hasBase64) throw new Error('filePath 与 fileByteBase64 必须且只能提供一个。');
  if (!String(input.targetLang || '').trim()) throw new Error('targetLang 不能为空。');

  let bytes: Buffer;
  let fileName: string;
  if (hasPath) {
    const requestedPath = String(input.filePath).trim();
    if (!path.isAbsolute(requestedPath)) throw new Error('filePath 必须是绝对路径。');
    const stat = fs.lstatSync(requestedPath);
    if (stat.isSymbolicLink() || !stat.isFile()) throw new Error('filePath 必须指向非符号链接的普通文件。');
    if (stat.size <= 0 || stat.size > TRANSLATE_MAX_FILE_BYTES) {
      throw new Error('翻译文件必须大于 0 字节且不超过 20 MB。');
    }
    fileName = normalizeTranslateFileName(input.fileName || path.basename(requestedPath));
    bytes = fs.readFileSync(requestedPath);
    if (bytes.length !== stat.size) throw new Error('翻译文件在读取期间发生变化，请重试。');
  } else {
    fileName = normalizeTranslateFileName(input.fileName);
    bytes = decodeTranslateBase64(String(input.fileByteBase64));
  }

  return {
    request: {
      FileByteBase64: bytes.toString('base64'),
      FileName: fileName,
      FromLang: String(input.fromLang || 'auto').trim() || 'auto',
      Lang: String(input.targetLang).trim(),
    },
    byteLength: bytes.length,
    sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
    auditFileName: fileName,
  };
}

export function decodeMcpTranslatedFile(result: TranslateFileResult | null | undefined): Buffer {
  const value = String(result?.FileByteBase64 || '').trim();
  if (!value) throw new Error('后端未返回翻译文件内容。');
  const bytes = Buffer.from(value, 'base64');
  if (bytes.length === 0 || bytes.length > TRANSLATE_MAX_RESULT_BYTES
      || bytes.toString('base64').replace(/=+$/u, '') !== value.replace(/=+$/u, '')) {
    throw new Error('后端返回的翻译文件无效或超过 25 MB。');
  }
  if (result?.ByteLength !== undefined && Number(result.ByteLength) !== bytes.length) {
    throw new Error('后端翻译文件长度回读不一致。');
  }
  return bytes;
}

export function saveMcpTranslatedFile(outputFilePath: string, bytes: Buffer): string {
  const rawPath = String(outputFilePath || '').trim();
  const resolved = path.resolve(rawPath);
  if (!path.isAbsolute(rawPath)) throw new Error('outputFilePath 必须是绝对路径。');
  if (fs.existsSync(resolved)) throw new Error('outputFilePath 已存在；为避免覆盖，请使用新的文件名。');
  const parentStat = fs.lstatSync(path.dirname(resolved));
  if (!parentStat.isDirectory() || parentStat.isSymbolicLink()) {
    throw new Error('outputFilePath 的父目录必须是非符号链接目录。');
  }
  fs.writeFileSync(resolved, bytes, { flag: 'wx' });
  return resolved;
}
