/*
 * Microi V8 前端标准开发包。
 * 面向 Vue 3 与 uni-app 项目，不强依赖固定的界面库或状态管理方案。
 * 统一封装吾码接口引擎、表单引擎、文件服务、登录态与旧版 V8 前端接口。
 */

// 只有平台明确的认证状态码才允许清理 DiyToken；Code=-1 可能只是普通业务失败。
const DEFAULT_AUTH_CODES = [401, 1001, 1002];

// 禁用常见占位图和外部二维码资源，避免前端误把临时素材带到正式项目。
const DEFAULT_BLOCKED_ASSET = /(qrserver\.com|create-qr-code|picsum\.photos|placehold\.co|placeholder\.com|dummyimage\.com)/i;

const PLATFORM_SYS_CONFIG_FALLBACK_STATUSES = new Set([404, 405, 501]);

export function shouldFallbackPlatformSysConfig(value) {
  const status = Number(value?.response?.status ?? value?.statusCode ?? value?.status ?? 0);
  if (PLATFORM_SYS_CONFIG_FALLBACK_STATUSES.has(status)) return true;
  const payload = value?.response?.data !== undefined ? value.response.data : value;
  if (!payload || Number(payload.Code) === 1) return false;
  const message = String(payload.Msg || payload.Message || '').toLowerCase();
  return message.includes('sys_apiengine')
    && message.includes('platform-sys-config')
    && (message.includes('noexistdata') || message.includes('不存在的数据') || message.includes('不存在'));
}

// 兼容浏览器、uni-app、小程序运行时以及测试环境中的全局对象读取。
function getGlobalValue(key) {
  try {
    if (typeof globalThis !== 'undefined' && globalThis[key] !== undefined) return globalThis[key];
  } catch (e) {}
  return undefined;
}

function getUni() {
  try {
    if (typeof uni !== 'undefined' && uni && typeof uni === 'object') return uni;
  } catch (e) {}
  const runtimeUni = getGlobalValue('uni');
  return runtimeUni && typeof runtimeUni === 'object' ? runtimeUni : null;
}

function hasWindow() {
  return typeof window !== 'undefined' && !!window;
}

// 下面这些方法只做路径与查询参数拼装，不参与业务语义判断。
function normalizeBase(url) {
  return String(url || '').replace(/\/+$/, '');
}

function trimLeftSlash(value) {
  return String(value || '').replace(/^\/+/, '');
}

function joinUrl(base, path) {
  const value = String(path || '');
  if (/^(https?:|data:|blob:|file:)/i.test(value)) return value;
  return `${normalizeBase(base)}/${trimLeftSlash(value)}`;
}

export function isApiEngineRequestUrl(value) {
  const text = String(value || '').trim();
  if (!text) return false;
  const withoutOrigin = text.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]+/i, '');
  const path = withoutOrigin.split(/[?#]/, 1)[0];
  return /^\/?apiengine(?:\/|$)/i.test(path);
}

function appendQuery(url, key, value) {
  if (!value || new RegExp(`[?&]${key}=`, 'i').test(url)) return url;
  const sep = url.indexOf('?') >= 0 ? '&' : '?';
  return `${url}${sep}${key}=${encodeURIComponent(value)}`;
}

function appendQueryObject(url, data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return url;
  const parts = [];
  Object.keys(data).forEach((key) => {
    const value = data[key];
    if (value === undefined || value === null || value === '') return;
    const serialized = typeof value === 'object' ? JSON.stringify(value) : String(value);
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(serialized)}`);
  });
  if (!parts.length) return url;
  return `${url}${url.indexOf('?') >= 0 ? '&' : '?'}${parts.join('&')}`;
}

function parseMaybeJson(value, fallback = {}) {
  if (typeof value !== 'string') return value == null ? fallback : value;
  const text = value.trim();
  if (!text) return fallback;
  try {
    return JSON.parse(text);
  } catch (e) {
    return fallback;
  }
}

// 没有 uni 或浏览器缓存时退回内存缓存，保证单元测试和服务端渲染不会崩溃。
function createMemoryStorage() {
  const cache = new Map();
  return {
    get(key) {
      return cache.has(key) ? cache.get(key) : '';
    },
    set(key, value) {
      cache.set(key, value);
    },
    remove(key) {
      cache.delete(key);
    }
  };
}

function createDefaultStorage() {
  const runtimeUni = getUni();
  if (runtimeUni && typeof runtimeUni.getStorageSync === 'function') {
    return {
      get(key) {
        try {
          return runtimeUni.getStorageSync(key) || '';
        } catch (e) {
          return '';
        }
      },
      set(key, value) {
        try {
          runtimeUni.setStorageSync(key, value);
        } catch (e) {}
      },
      remove(key) {
        try {
          runtimeUni.removeStorageSync(key);
        } catch (e) {}
      }
    };
  }

  if (hasWindow() && window.localStorage) {
    return {
      get(key) {
        try {
          return window.localStorage.getItem(key) || '';
        } catch (e) {
          return '';
        }
      },
      set(key, value) {
        try {
          window.localStorage.setItem(key, value);
        } catch (e) {}
      },
      remove(key) {
        try {
          window.localStorage.removeItem(key);
        } catch (e) {}
      }
    };
  }

  return createMemoryStorage();
}

function serializeUser(value) {
  if (!value) return '';
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function deserializeUser(value) {
  if (!value) return null;
  if (typeof value === 'object') return value;
  return parseMaybeJson(value, null);
}

const uploadPathKeys = [
  // Path/FilePathName are the durable value stored by the upload field. Url/PreviewUrl
  // may be a short-lived private-file signature and must never prevent re-signing.
  'Path', 'FilePathName', 'FilePath', 'FullPath',
  'Url', 'FileUrl', 'FileURL', 'PreviewUrl', 'PreviewURL', 'FullUrl', 'Src', 'Href',
  'path', 'filePathName', 'filePath', 'fullPath',
  'url', 'fileUrl', 'previewUrl', 'fullUrl', 'src', 'href'
];

// 吾码文件字段可能是旧版绝对/相对字符串、新版单图对象、多图数组，
// 也可能是上述结构序列化后的 JSON 字符串；这里统一抽取第一个有效路径。
function extractUploadPath(value, depth = 0) {
  if (depth > 6 || value === null || value === undefined) return '';
  if (Array.isArray(value)) {
    for (const item of value) {
      const path = extractUploadPath(item, depth + 1);
      if (path) return path;
    }
    return '';
  }
  if (typeof value === 'object') {
    for (const key of uploadPathKeys) {
      const path = extractUploadPath(value[key], depth + 1);
      if (path) return path;
    }
    return '';
  }

  const text = String(value || '').trim();
  if (!text) return '';
  if ((text.startsWith('{') && text.endsWith('}')) || (text.startsWith('[') && text.endsWith(']'))) {
    return extractUploadPath(parseMaybeJson(text, text), depth + 1);
  }
  return text;
}

function normalizeUploadEntries(value) {
  if (!value) return [];
  let parsed = value;
  if (typeof parsed === 'string') {
    const text = parsed.trim();
    if (!text) return [];
    if ((text.startsWith('[') && text.endsWith(']')) || (text.startsWith('{') && text.endsWith('}'))) {
      parsed = parseMaybeJson(text, text);
    }
  }
  const items = Array.isArray(parsed) ? parsed : [parsed];
  return items.map((item) => ({ item, path: extractUploadPath(item) })).filter((entry) => entry.path);
}

// 旧调用方依赖路径数组，继续保持返回类型；需要 Name/Size/Id 等元数据时
// 使用 normalizeUploadEntries，禁止把上传对象 String(...) 后再解析。
function normalizeUploadValue(value) {
  return normalizeUploadEntries(value).map((entry) => entry.path);
}

function normalizeUploadData(body) {
  const raw = Array.isArray(body && body.Data) ? (body.Data[0] || {}) : ((body && body.Data) || {});
  const path = raw.Path || raw.FilePathName || raw.FilePath || raw.FullPath || raw.Url || raw.FileUrl || '';
  const url = raw.Url || raw.FileUrl || raw.FileURL || raw.PreviewUrl || raw.PreviewURL || '';
  return { ...raw, Path: path, Url: url };
}

function firstUploadContextValue(sources, keys) {
  for (const source of sources) {
    if (!source || typeof source !== 'object') continue;
    for (const key of keys) {
      const value = source[key];
      if (value === undefined || value === null) continue;
      const text = String(value).trim();
      if (text) return text;
    }
  }
  return '';
}

// 标准表单字段上传必须携带可由服务端回查的字段与权限线索。
// Limit/Path 仍会发送以兼容旧端，但绝不能作为公私桶的授权事实。
export function buildFormFieldUploadData(options = {}) {
  const nested = options.formFieldContext || options.fileContext || options.uploadContext || {};
  const sources = [nested, options];
  const result = {};
  const formEngineKey = firstUploadContextValue(sources, ['formEngineKey', 'FormEngineKey', 'tableName', 'TableName']);
  const fieldId = firstUploadContextValue(sources, ['fieldId', 'FieldId']);
  const formDataId = firstUploadContextValue(sources, ['formDataId', 'FormDataId', 'rowId', 'RowId']);
  const sysMenuId = firstUploadContextValue(sources, ['sysMenuId', 'SysMenuId', 'menuId', 'MenuId']);
  if (formEngineKey) result.FormEngineKey = formEngineKey;
  if (fieldId) result.FieldId = fieldId;
  if (formDataId) result.FormDataId = formDataId;
  if (sysMenuId) result.SysMenuId = sysMenuId;

  for (const source of sources) {
    if (!source || typeof source !== 'object') continue;
    const tableChildAuth = source.tableChildAuth || source._TableChildAuth || source.TableChildAuth;
    if (!tableChildAuth) continue;
    result._TableChildAuth = typeof tableChildAuth === 'string'
      ? tableChildAuth
      : JSON.stringify(tableChildAuth);
    break;
  }
  return result;
}

function normalizeClientUploadPath(value) {
  let path = String(value || 'upload').trim().replace(/\\/g, '/');
  if (/^(https?:|data:|blob:|file:)/i.test(path)) throw new Error('上传路径不合法。');
  path = path.replace(/^\/+/, '').replace(/\/+$/, '').replace(/\/{2,}/g, '/');
  if (!path || path.startsWith('~') || path.includes('..') || path.includes(':')) {
    throw new Error('上传路径不合法。');
  }
  const parts = path.split('/').filter(Boolean);
  if (!parts.length || parts.some((item) => item === '.' || item === '..')) {
    throw new Error('上传路径不合法。');
  }
  return parts.join('/');
}

const INTERACTIVE_UPLOAD_ROOTS = new Set(['file', 'img', 'avatar', 'editor']);

function normalizeInteractiveUploadPath(value, options, action) {
  const requested = normalizeClientUploadPath(value);
  if (action !== 'UniappUpload' || options.allowCustomPath === true) return requested;
  if (!requested.includes('/') && INTERACTIVE_UPLOAD_ROOTS.has(requested.toLowerCase())) {
    return requested.toLowerCase();
  }
  // 后端负责在 HDFS 对象路径中追加 OsClient 和日期；交互式普通用户只提交平台一级目录。
  return options.preview === false ? 'file' : 'img';
}

function normalizeFileUrlData(data, assetUrl, fallback = '') {
  const raw = Array.isArray(data) ? (data[0] || '') : (data || '');
  if (typeof raw === 'string') return assetUrl(raw || fallback);
  const url = raw.Url || raw.FileUrl || raw.FileURL || raw.PreviewUrl || raw.PreviewURL || raw.FullUrl || '';
  const path = raw.Path || raw.FilePathName || raw.FilePath || raw.FullPath || '';
  return assetUrl(url || path || fallback);
}

function isLocalPackagedAsset(path) {
  return /^(?:\.\/)?\/?static\//i.test(String(path || ''));
}

function hasPublicUploadFlag(value) {
  if (!value || typeof value !== 'object') return false;
  const raw = Array.isArray(value) ? (value[0] || {}) : value;
  return raw.Limit === false || raw.Limit === 0 || String(raw.Limit).toLowerCase() === 'false' ||
    raw.IsPrivate === false || raw.Private === false || raw.Public === true;
}

function hasPrivateUploadFlag(value) {
  if (!value || typeof value !== 'object') return false;
  const raw = Array.isArray(value) ? (value[0] || {}) : value;
  return [raw.Limit, raw.IsPrivate, raw.Private].some(flag =>
    flag === true || flag === 1 || /^(true|1)$/i.test(String(flag))) || raw.Public === false;
}

function isKnownPublicUploadPath(path) {
  // 表单字段的公私桶由服务端字段配置决定，不能仅凭 /tenant/img 等路径猜测。
  // 这里只识别平台明确约定为公有资源的目录；其它路径结合响应 Limit 或签名上下文处理。
  return /^\/?(?:public|mci-public|xjy\/xjy\/miniapp-assets|xjy\/miniapp\/share)\//i.test(String(path || ''));
}

function getHeaderValue(headers, key) {
  if (!headers) return '';
  const lower = key.toLowerCase();
  for (const name of Object.keys(headers)) {
    if (String(name).toLowerCase() === lower) return headers[name];
  }
  return '';
}

function setSingletonHeader(headers, key, value) {
  const lower = String(key).toLowerCase();
  Object.keys(headers).forEach((name) => {
    if (String(name).toLowerCase() === lower) delete headers[name];
  });
  if (value !== undefined && value !== null && value !== '') headers[key] = value;
}

function normalizeBearer(value) {
  const text = String(value || '').trim();
  return /^Bearer\s+/i.test(text) ? text.replace(/^Bearer\s+/i, '') : text;
}

// 兼容浏览器上传对象、组件包装对象和 uni-app 临时文件路径。
function isUploadFileLike(value) {
  if (!value) return false;
  if (typeof Blob !== 'undefined' && value instanceof Blob) return true;
  return typeof value.arrayBuffer === 'function';
}

function pickUploadFileLike(value) {
  if (!value) return null;
  if (isUploadFileLike(value)) return value;
  if (typeof value !== 'object') return null;
  const keys = ['file', 'raw', 'blob', 'originFileObj', 'tempFile', 'data'];
  for (const key of keys) {
    const picked = pickUploadFileLike(value[key]);
    if (picked) return picked;
  }
  return null;
}

function pickUploadFileName(value) {
  if (!value) return '';
  if (typeof value === 'object') {
    if (value.name) return String(value.name);
    const keys = ['file', 'raw', 'blob', 'originFileObj', 'tempFile', 'data'];
    for (const key of keys) {
      const name = pickUploadFileName(value[key]);
      if (name) return name;
    }
    const path = value.path || value.tempFilePath || value.url || value.src || value.localUrl || value.fullPath || '';
    if (path) return inferUploadFileName(path);
  }
  return '';
}

function inferUploadFileName(value) {
  const text = String(value || '').split('?')[0].split('#')[0];
  const name = decodeURIComponent((text.split('/').pop() || '').trim());
  return name && name.indexOf(':') < 0 ? name : '';
}

function pickUploadFileSource(filePath, options = {}) {
  const candidates = [options.file, filePath];
  for (const item of candidates) {
    if (!item) continue;
    if (typeof item === 'string') return item;
    if (typeof item === 'object') {
      const path = item.path || item.tempFilePath || item.url || item.src || item.localUrl || item.fullPath || '';
      if (path) return String(path);
    }
  }
  return '';
}

async function resolveFetchUploadFile(filePath, options = {}) {
  const direct = pickUploadFileLike(options.file) || pickUploadFileLike(filePath);
  const name = options.fileName || pickUploadFileName(options.file) || pickUploadFileName(filePath) || inferUploadFileName(filePath) || 'file';
  if (direct) return { file: direct, name };

  const source = pickUploadFileSource(filePath, options);
  if (source && typeof fetch === 'function' && /^(blob:|data:)/i.test(source)) {
    const res = await fetch(source);
    const blob = await res.blob();
    return { file: blob, name };
  }
  return { file: null, name };
}

// 控制接口并发，适合列表页批量请求时给后端和小程序运行时减压。
function createQueue(maxConcurrent) {
  const limit = Number(maxConcurrent || 0);
  if (!limit || limit <= 0) {
    return async function runNow(task) {
      return task();
    };
  }

  let active = 0;
  const waiting = [];
  function release() {
    if (waiting.length) {
      const next = waiting.shift();
      // Transfer the completed request's slot to the next task; active stays unchanged.
      next();
    } else {
      active = Math.max(0, active - 1);
    }
  }

  return function runQueued(task) {
    return new Promise((resolve, reject) => {
      const start = () => {
        Promise.resolve()
          .then(task)
          .then(resolve, reject)
          .finally(release);
      };
      if (active < limit) {
        active += 1;
        start();
      } else {
        waiting.push(start);
      }
    });
  };
}

function defaultToast(message) {
  const runtimeUni = getUni();
  if (runtimeUni && typeof runtimeUni.showToast === 'function') {
    runtimeUni.showToast({ title: String(message || ''), icon: 'none' });
    return;
  }
  if (hasWindow() && typeof window.alert === 'function') window.alert(String(message || ''));
}

function defaultConfirm(message) {
  const runtimeUni = getUni();
  if (runtimeUni && typeof runtimeUni.showModal === 'function') {
    return new Promise((resolve) => {
      runtimeUni.showModal({
        title: '',
        content: String(message || ''),
        success: (res) => resolve(!!res.confirm),
        fail: () => resolve(false)
      });
    });
  }
  if (hasWindow() && typeof window.confirm === 'function') return Promise.resolve(window.confirm(String(message || '')));
  return Promise.resolve(true);
}

// fetch 的超时需要 AbortController；不支持时由运行时自身处理。
function createFetchTimeout(timeout) {
  if (typeof AbortController === 'undefined') return {};
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, Number(timeout || 30000));
  return { signal: controller.signal, didTimeout: () => timedOut, cleanup: () => clearTimeout(timer) };
}

function getSafeArea() {
  const runtimeUni = getUni();
  if (runtimeUni && typeof runtimeUni.getSystemInfoSync === 'function') {
    try {
      const info = runtimeUni.getSystemInfoSync();
      const insets = info.safeAreaInsets || {};
      const safeArea = info.safeArea || {};
      return {
        top: Number(insets.top || safeArea.top || info.statusBarHeight || 0),
        bottom: Number(insets.bottom || 0),
        left: Number(insets.left || 0),
        right: Number(insets.right || 0),
        statusBarHeight: Number(info.statusBarHeight || 0),
        windowHeight: Number(info.windowHeight || 0),
        windowWidth: Number(info.windowWidth || 0),
        platform: info.platform || ''
      };
    } catch (e) {}
  }
  return { top: 0, bottom: 0, left: 0, right: 0, statusBarHeight: 0, windowHeight: 0, windowWidth: 0, platform: '' };
}

// 常用日期、数字与显示格式化，兼容旧版前端 V8 写法。
function formatDate(value, format = 'yyyy-MM-dd HH:mm:ss') {
  const date = value instanceof Date ? value : new Date(value || Date.now());
  if (Number.isNaN(date.getTime())) return '';
  const pad = (num, len = 2) => String(num).padStart(len, '0');
  const map = {
    yyyy: date.getFullYear(),
    MM: pad(date.getMonth() + 1),
    dd: pad(date.getDate()),
    HH: pad(date.getHours()),
    mm: pad(date.getMinutes()),
    ss: pad(date.getSeconds()),
    SSS: pad(date.getMilliseconds(), 3)
  };
  return Object.keys(map).reduce((text, key) => text.replace(new RegExp(key, 'g'), map[key]), format);
}

function toNumber(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function maskPhone(value) {
  const text = String(value || '');
  return text.length >= 7 ? `${text.slice(0, 3)}****${text.slice(-4)}` : text;
}

function formatCompactNumber(value, digits = 2) {
  const num = toNumber(value, 0);
  const abs = Math.abs(num);
  if (abs >= 100000000) return `${(num / 100000000).toFixed(digits).replace(/\.?0+$/, '')}亿`;
  if (abs >= 10000) return `${(num / 10000).toFixed(digits).replace(/\.?0+$/, '')}万`;
  return `${num}`;
}

function addTime(value, unit, number) {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value || Date.now());
  const amount = Number(number || 0);
  switch (unit) {
    case 's':
      date.setSeconds(date.getSeconds() + amount);
      break;
    case 'n':
    case 'm':
      date.setMinutes(date.getMinutes() + amount);
      break;
    case 'h':
      date.setHours(date.getHours() + amount);
      break;
    case 'd':
      date.setDate(date.getDate() + amount);
      break;
    case 'w':
      date.setDate(date.getDate() + amount * 7);
      break;
    case 'q':
      date.setMonth(date.getMonth() + amount * 3);
      break;
    case 'M':
      date.setMonth(date.getMonth() + amount);
      break;
    case 'y':
      date.setFullYear(date.getFullYear() + amount);
      break;
    default:
      date.setMilliseconds(date.getMilliseconds() + amount);
      break;
  }
  return date;
}

function diffTime(value, unit, value2) {
  const d1 = value instanceof Date ? value : new Date(value);
  const d2 = value2 instanceof Date ? value2 : new Date(value2 || Date.now());
  const t1 = d1.getTime();
  const t2 = d2.getTime();
  const year = d2.getFullYear() - d1.getFullYear();
  const map = {
    y: year,
    q: year * 4 + Math.floor(d2.getMonth() / 4) - Math.floor(d1.getMonth() / 4),
    M: year * 12 + d2.getMonth() - d1.getMonth(),
    m: year * 12 + d2.getMonth() - d1.getMonth(),
    ms: t2 - t1,
    w: Math.floor((t2 + 345600000) / 604800000) - Math.floor((t1 + 345600000) / 604800000),
    d: Math.floor(t2 / 86400000) - Math.floor(t1 / 86400000),
    h: Math.floor(t2 / 3600000) - Math.floor(t1 / 3600000),
    n: Math.floor(t2 / 60000) - Math.floor(t1 / 60000),
    s: Math.floor(t2 / 1000) - Math.floor(t1 / 1000)
  };
  return map[unit];
}

// 老项目里常用 Date.prototype.Format/AddTime/DiffTime，这里只在缺失时补齐。
function installDatePrototypeCompat() {
  if (typeof Date === 'undefined' || !Date.prototype) return;
  if (typeof Date.prototype.Format !== 'function') {
    Object.defineProperty(Date.prototype, 'Format', {
      configurable: true,
      writable: true,
      value(format) {
        return format ? formatDate(this, format) : this;
      }
    });
  }
  if (typeof Date.prototype.AddTime !== 'function') {
    Object.defineProperty(Date.prototype, 'AddTime', {
      configurable: true,
      writable: true,
      value(unit, number) {
        return addTime(this, unit, number);
      }
    });
  }
  if (typeof Date.prototype.DiffTime !== 'function') {
    Object.defineProperty(Date.prototype, 'DiffTime', {
      configurable: true,
      writable: true,
      value(unit, time2) {
        return diffTime(this, unit, time2);
      }
    });
  }
}

// BEGIN GENERATED PUBLIC RESOURCE ROUTER; source SHA256 724a7bfc54e88d348232943681bd70505d5c3af2b2be7b84992be8c574a1f5fc
const createSdkPublicResourceClient = (() => {
// 公有资源路由的纯校验器与实际消费者桥接；私有分支继续走既有授权接口。
const HASH = /^[a-f0-9]{64}$/;
const IDENTIFIER = /^[a-zA-Z0-9_-]{1,64}$/;
const BLOCKED = /^(?:\.git|\.env|private|private-source|privatesource|source|_origin)$/i;

function key(value) {
  if (typeof value !== 'string' || !value || value.length > 1000 || /[\\%?#:\u0000-\u001f\u007f]/.test(value)
      || value.split('/').some(part => !part || part === '.' || part === '..' || BLOCKED.test(part)) || /\.map$/i.test(value)) throw Error('InvalidPublicObjectKey');
  encodeURIComponent(value); // Reject malformed UTF-16 rather than changing the key.
  return value;
}
const encodeKey = value => value.split('/').map(encodeURIComponent).join('/');
function primaryHttpUrl(value) {
  if (typeof URL === 'function') return new URL(value);
  // 小程序可能没有 WHATWG URL；这里只校验原始主地址，不仿造全局 URL 或据此签发备份路由。
  // 无法可靠识别的主机（含凭据、编码主机、IPv6/国际域名）保持失败关闭。
  if (typeof value !== 'string' || /[\\@\u0000-\u0020\u007f]/.test(value)) throw Error('InvalidPublicBinding');
  const match = /^(https?):\/\/([a-z0-9.-]+)(?::([0-9]{1,5}))?(\/[^?#]*)?(\?[^#]*)?(#.*)?$/i.exec(value);
  if (!match || match[2].length > 253 || match[2].split('.').some(label =>
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
      || (match[3] && Number(match[3]) > 65535)) throw Error('InvalidPublicBinding');
  return { protocol: match[1].toLowerCase() + ':', pathname: match[4] || '/',
    search: match[5] || '', hash: match[6] || '', username: '', password: '' };
}
function plainBase(value, originOnly = false, legacyPrimary = false) {
  if (typeof value !== 'string' || /[\\%?#@\u0000-\u0020\u007f]/.test(value)) throw Error('InvalidPublicBinding');
  const parsed = legacyPrimary ? primaryHttpUrl(value) : new URL(value);
  if ((parsed.protocol !== 'https:' && !(legacyPrimary && parsed.protocol === 'http:')) || parsed.username || parsed.password || parsed.search || parsed.hash
      || (originOnly && parsed.pathname !== '/')) throw Error('InvalidPublicBinding');
  return value.replace(/\/+$/, '');
}
function bindingSnapshot(binding) {
  if (!binding || !IDENTIFIER.test(binding.tenant) || !IDENTIFIER.test(binding.storageOwnerTenant)
      || !HASH.test(binding.targetConfigHash) || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(binding.publicBucket)
      || binding.publicBucket.includes('..') || binding.publicBucket === binding.privateBucket) throw Error('InvalidPublicBinding');
  const value = { tenant: binding.tenant, storageOwnerTenant: binding.storageOwnerTenant.toLowerCase(),
    primaryBase: plainBase(binding.primaryBase), backupOrigin: plainBase(binding.backupOrigin, true),
    publicBucket: binding.publicBucket, targetConfigHash: binding.targetConfigHash,
    sourceMappings: (binding.sourceMappings || []).map(item => ({ origin: plainBase(item.origin, true),
      pathPrefix: item.pathPrefix ? key(item.pathPrefix.replace(/\/+$/, '')) + '/' : '' })) };
  if (!value.sourceMappings.length || value.sourceMappings.length > 20) throw Error('InvalidPublicBinding');
  return { ...value, identity: JSON.stringify(value) };
}
function legacyPublicFallback(input, binding) {
  if (!input || input.private === true || typeof input.path !== 'string') return '';
  const path = input.path;
  try {
    if (/^https?:/i.test(path)) {
      const url = primaryHttpUrl(path);
      return !/[\\\u0000-\u0020\u007f]/.test(path) && !url.username && !url.password ? path : '';
    }
    if (path.startsWith('//') || path.startsWith('.')) return '';
    if (/[\\\u0000-\u001f\u007f]/.test(path)) return '';
    const relative = path.startsWith('/') ? path.slice(1) : path;
    const decoratedAt = relative.search(/[?#]/);
    const rawKey = decoratedAt < 0 ? relative : relative.slice(0, decoratedAt);
    const suffix = decoratedAt < 0 ? '' : relative.slice(decoratedAt);
    const objectKey = key(rawKey.split('/').map(part => decodeURIComponent(part)).join('/'));
    // Preserve the tenant's existing HTTP FileServer only for the original
    // public fallback. Verified backup/alias bindings remain HTTPS-only.
    return plainBase(binding?.primaryBase, false, true) + '/' + encodeKey(objectKey) + suffix;
  } catch { return ''; }
}
function identify(input, binding) {
  if (!input || input.private === true) return { input, accepted: false, reason: 'PrivateRoutingNotSupported', primaryUrl: '' };
  const path = input.path;
  try {
    if (typeof path !== 'string' || !path) throw Error('InvalidInput');
    if (/^https?:/i.test(path)) {
      if (/[\\?#@\u0000-\u001f\u007f]/.test(path)) throw Error('SignedOrDecoratedUrlNotEligible');
      const parsed = new URL(path);
      const mapping = binding.sourceMappings.find(value => new URL(value.origin).origin === parsed.origin);
      if (!mapping || parsed.protocol !== 'https:') throw Error('UnmanagedOrigin');
      // Check raw path before URL() can normalize dot segments.
      const begin = path.indexOf('/', path.indexOf('://') + 3);
      if (begin < 0) throw Error('ObjectKeyMissing');
      const objectKey = key(path.slice(begin + 1).split('/').map(part => {
        const decoded = decodeURIComponent(part);
        if (/[\/%\\?#:\u0000-\u001f\u007f]/.test(decoded)) throw Error('InvalidEncodedPath');
        return decoded;
      }).join('/'));
      if (!objectKey.startsWith(mapping.pathPrefix)) throw Error('BucketPrefixMismatch');
      return { accepted: true, objectKey: key(objectKey.slice(mapping.pathPrefix.length)), primaryUrl: path };
    }
    // Protocol-relative, traversal and double-slash paths are never interpreted
    // as the configured public bucket. A single leading slash is legacy input.
    if (path.startsWith('//') || path.startsWith('.')) throw Error('UnmanagedRelativePath');
    const objectKey = key(path.startsWith('/') ? path.slice(1) : path);
    return { accepted: true, objectKey, primaryUrl: binding.primaryBase + '/' + encodeKey(objectKey) };
  } catch (error) { return { accepted: false, reason: error.message, primaryUrl: legacyPublicFallback(input, binding) }; }
}
function original(item, reason) {
  return Object.freeze({ useBackup: false, url: item.primaryUrl, primaryUrl: item.primaryUrl,
    objectKey: item.objectKey || null, reason });
}
function acceptedRoute(row, item, binding, time) {
  if (!row || row.UseBackup !== true || row.ObjectKey !== item.objectKey || !HASH.test(row.SourceRevision)
      || !HASH.test(row.ResourceId) || row.TargetConfigHash !== binding.targetConfigHash
      || !Number.isSafeInteger(row.ExpiresAtUtc) || row.ExpiresAtUtc * 1000 <= time
      || row.ExpiresAtUtc * 1000 > time + 300000 || typeof row.Url !== 'string' || /[?#@\\]/.test(row.Url)) return null;
  const prefix = binding.backupOrigin + '/' + binding.publicBucket + '/_microi-hotspot/public/v3/'
    + binding.storageOwnerTenant + '/' + row.ResourceId + '/' + row.SourceRevision + '/';
  if (!row.Url.startsWith(prefix)) return null;
  const rest = row.Url.slice(prefix.length), slash = rest.indexOf('/');
  if (!/^[a-f0-9]{32}$/.test(rest.slice(0, slash)) || rest.slice(slash + 1) !== encodeKey(item.objectKey)) return null;
  return Object.freeze({ useBackup: true, url: row.Url, primaryUrl: item.primaryUrl, objectKey: item.objectKey,
    expiresAt: row.ExpiresAtUtc * 1000, reason: 'VerifiedPublicReplica' });
}

function createPublicResourceRouter({ getBinding, resolveBatch, now = Date.now, maxEntries = 512, timeoutMs = 5000 }) {
  if (typeof getBinding !== 'function' || typeof resolveBatch !== 'function' || !Number.isInteger(maxEntries)
      || maxEntries < 1 || maxEntries > 10000 || !Number.isInteger(timeoutMs)
      || timeoutMs < 1 || timeoutMs > 30000) throw Error('InvalidRouterDependencies');
  const cache = new Map(), pending = new Map(), cooldown = new Map();
  const cacheKey = (binding, item) => binding.identity + '\n' + item.objectKey;
  const put = (map, id, value) => { map.delete(id); map.set(id, value); while (map.size > maxEntries) map.delete(map.keys().next().value); };
  function cached(binding, item) {
    const id = cacheKey(binding, item), time = now();
    if ((cooldown.get(id) || 0) > time) return original(item, 'BackupFailureCooldown');
    const hit = cache.get(id);
    if (hit && hit.until > time) return hit.route.useBackup ? Object.freeze({ ...hit.route, primaryUrl: item.primaryUrl }) : original(item, hit.route.reason);
    cache.delete(id); cooldown.delete(id); return null;
  }
  function snapshot() { return bindingSnapshot(getBinding()); }
  function fallback(input) { try { return legacyPublicFallback(input, getBinding()); } catch { return legacyPublicFallback(input, null); } }

  async function resolveMany(inputs) {
    if (!Array.isArray(inputs) || inputs.length > 100) throw Error('ResourceBatchLimitExceeded');
    let binding;
    try { binding = snapshot(); }
    catch { return inputs.map(item => original({ primaryUrl: fallback(item) }, 'BackupBindingUnavailable')); }
    const work = [], created = [];
    const tasks = inputs.map(input => {
      const item = identify(input, binding);
      if (!item.accepted) return Promise.resolve(original(item, item.reason));
      const known = cached(binding, item); if (known) return Promise.resolve(known);
      const id = cacheKey(binding, item);
      if (pending.has(id)) return pending.get(id).then(route => Object.freeze({ ...route, primaryUrl: item.primaryUrl,
        url: route.useBackup ? route.url : item.primaryUrl }));
      let done; const promise = new Promise(resolve => { done = resolve; });
      pending.set(id, promise); work.push(item); created.push({ item, id, done, promise }); return promise;
    });
    if (work.length) {
      // Do not pass secrets, arbitrary URLs or a caller-selected storage endpoint.
      const controller = new AbortController(); let timer;
      Promise.race([
        Promise.resolve().then(() => resolveBatch({ ObjectKeys: work.map(item => item.objectKey), OsClient: binding.tenant }, { signal: controller.signal })),
        new Promise((_, reject) => { timer = setTimeout(() => reject(Error('ResolverTimeout')), timeoutMs); })
      ])
        .then(response => {
          let current; try { current = snapshot(); } catch { current = null; }
          const data = response?.Code === 1 ? response.Data : null;
          const valid = current?.identity === binding.identity && data?.Protocol === 'GenericPublicResourceRoutes/1'
            && data.TargetConfigHash === binding.targetConfigHash && Array.isArray(data.Routes) && data.Routes.length <= 100;
          const rows = new Map(), duplicates = new Set();
          if (valid) for (const row of data.Routes) {
            if (rows.has(row?.ObjectKey)) duplicates.add(row.ObjectKey);
            rows.set(row?.ObjectKey, row);
          }
          for (const job of created) {
            const time = now();
            const route = valid && !duplicates.has(job.item.objectKey)
              ? acceptedRoute(rows.get(job.item.objectKey), job.item, binding, time) : null;
            const selected = (cooldown.get(job.id) || 0) > time ? original(job.item, 'BackupFailureCooldown')
              : route || original(job.item, current?.identity !== binding.identity ? 'TenantOrBindingChanged' : 'VerifiedRouteUnavailable');
            put(cache, job.id, { route: selected, until: selected.useBackup ? selected.expiresAt : time + 15000 });
            job.done(selected);
          }
        })
        .catch(() => {
          for (const job of created) { const route = original(job.item, 'ResolverUnavailable');
            put(cache, job.id, { route, until: now() + 15000 }); job.done(route); }
        })
        .finally(() => { clearTimeout(timer); controller.abort();
          for (const job of created) if (pending.get(job.id) === job.promise) pending.delete(job.id); });
    }
    return Promise.all(tasks);
  }
  return Object.freeze({
    resolveMany,
    async resolve(input) { return (await resolveMany([input]))[0]; },
    // Sync compatibility is cache-only. Callers must pre-resolve before assigning
    // src/href if their FIRST request must avoid the original CDN/OSS endpoint.
    peek(input) {
      try { const binding = snapshot(), item = identify(input, binding);
        return item.accepted ? cached(binding, item) || original(item, 'NotResolvedYet') : original(item, item.reason); }
      catch { return original({ primaryUrl: fallback(input) }, 'BackupBindingUnavailable'); }
    },
    reportFailure(input) {
      try { const binding = snapshot(), item = identify(input, binding);
        if (!item.accepted) return original(item, item.reason);
        const id = cacheKey(binding, item); cache.delete(id); put(cooldown, id, now() + 30000);
        return original(item, 'BackupFailureCooldown'); }
      catch { return original({ primaryUrl: fallback(input) }, 'BackupBindingUnavailable'); }
    },
    clear() { cache.clear(); cooldown.clear(); }
  });
}

/**
 * DiyCommon 与真实批量解析器的桥接。配置只从当前租户的原生 Binding 回读，
 * 不将 SaaS 私桶名/凭据塞入前端。首次 src 赋值必须等待 resolve。
 */
function createExactAliasRouter({ getBinding, post, now }) {
  const cache = new Map(), pending = new Map(), cooldown = new Map(); let queue = [], scheduled = false;
  const put = (map, id, value) => { map.delete(id); map.set(id, value); while (map.size > 512) map.delete(map.keys().next().value); };
  function pick(input) {
    try {
      const raw = getBinding(), b = bindingSnapshot(raw);
      if (input?.private !== false || raw.aliasUrlRoutingProtocol !== 'PublicSourceUrlRoutes/1'
          || typeof input.path !== 'string' || !input.path.startsWith('https://') || /[\\?#@\u0000-\u0020\u007f]/.test(input.path)) return null;
      const origin = new URL(input.path).origin;
      if (!raw.aliasCandidates.includes(origin)) return null;
      // Only parse the exact key here. Candidate membership is not authorization:
      // the server must revalidate this complete SourceUrl before returning NAS.
      const item = identify(input, { ...b, sourceMappings: [{ origin, pathPrefix: '' }] });
      return item.accepted ? { ...item, input, origin, binding: b, id: b.identity + '\nURL:' + input.path } : null;
    } catch { return null; }
  }
  async function flush() {
    scheduled = false; const jobs = queue; queue = [];
    while (jobs.length) {
      const origins = new Set(), batch = [];
      const identity = jobs[0].item.binding.identity;
      for (let index = 0; index < jobs.length && batch.length < 100;) {
        const job = jobs[index];
        if (job.item.binding.identity !== identity) { index++; continue; }
        if (!origins.has(job.item.origin) && origins.size === 2) { index++; continue; }
        origins.add(job.item.origin); batch.push(...jobs.splice(index, 1));
      }
      let response, timer;
      try { response = await Promise.race([post({ PublicUrls: batch.map(x => x.item.input.path), OsClient: batch[0].item.binding.tenant }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(Error('AliasResolverTimeout')), 5000); })]); }
      catch { response = null; }
      finally { clearTimeout(timer); }
      for (const job of batch) {
        const item = job.item, current = pick(item.input), time = now(), data = response?.Code === 1 ? response.Data : null;
        const rows = data?.Protocol === 'PublicSourceUrlRoutes/1' && data.TargetConfigHash === item.binding.targetConfigHash
          && Array.isArray(data.Routes) && data.Routes.length <= 100
          ? data.Routes.filter(x => x && typeof x === 'object' && !Array.isArray(x) && x.SourceUrl === item.input.path) : [];
        const row = rows.length === 1 ? rows[0] : null;
        const accepted = current?.id === item.id && row?.SourceOrigin === item.origin && HASH.test(row.SourceRoutingFingerprint)
          && row.ExpiresAtUtc * 1000 <= time + 60000 ? acceptedRoute(row, item, item.binding, time) : null;
        const route = (cooldown.get(item.id) || 0) > time ? original(item, 'BackupFailureCooldown')
          : accepted || original(item, 'VerifiedAliasRouteUnavailable');
        put(cache, item.id, { route, until: route.useBackup ? route.expiresAt : time + 15000 });
        pending.delete(item.id); job.done(route);
      }
    }
  }
  return {
    eligible: input => !!pick(input),
    async resolve(input) {
      const item = pick(input); if (!item) return null;
      if ((cooldown.get(item.id) || 0) > now()) return original(item, 'BackupFailureCooldown');
      const old = cache.get(item.id); if (old && old.until > now()) return old.route;
      if (pending.has(item.id)) return pending.get(item.id);
      let done; const result = new Promise(resolve => { done = resolve; }); pending.set(item.id, result);
      queue.push({ item, done }); if (!scheduled) { scheduled = true; queueMicrotask(flush); } return result;
    },
    reportFailure(input) { const item = pick(input); if (!item) return null;
      cache.delete(item.id); put(cooldown, item.id, now() + 30000); return original(item, 'BackupFailureCooldown'); },
    clear() { cache.clear(); cooldown.clear(); }
  };
}

function createPublicResourceClient({ getContext, post, now = Date.now, fetchHead = globalThis.fetch }) {
  let active = '', binding = null, bootstrap = null, expires = 0, generation = 0;
  let queue = [], scheduled = false;
  const context = () => {
    const value = getContext() || {};
    return { tenant: value.tenant, primaryBase: value.primaryBase?.replace(/\/+$/, ''),
      backupOrigin: value.backupOrigin?.replace(/\/+$/, '') };
  };
  const signature = value => JSON.stringify(value);
  const router = createPublicResourceRouter({ getBinding: () => binding || context(), resolveBatch: data => post(data), now });
  const aliases = createExactAliasRouter({ getBinding: () => binding, post, now });
  const fallback = input => Object.freeze({ useBackup: false,
    url: legacyPublicFallback(input, context()), primaryUrl: legacyPublicFallback(input, context()), reason: 'BindingUnavailable' });
  async function ensureBinding() {
    const current = context(), id = signature(current);
    if (active !== id) { active = id; binding = null; bootstrap = null; expires = 0; generation++; router.clear(); aliases.clear(); }
    // 缺少浏览器原子能力时只使用经过校验的原 FileServer；不启动会悬挂或返回空地址的备份解析。
    if (typeof URL !== 'function' || typeof AbortController !== 'function' || typeof queueMicrotask !== 'function') return false;
    if (binding && expires > now()) return true;
    if (!binding && expires > now()) return false;
    if (bootstrap) return bootstrap;
    if (!current.backupOrigin || !IDENTIFIER.test(current.tenant || '')) return false;
    const revision = generation;
    const run = (async () => {
      let timer;
      try {
        const response = await Promise.race([post({ ObjectKeys: [], OsClient: current.tenant }),
          new Promise((_, reject) => { timer = setTimeout(() => reject(Error('BindingTimeout')), 5000); })]);
        const data = response?.Data, source = data?.Binding;
        if (generation !== revision || signature(context()) !== id || response?.Code !== 1 || data?.Protocol !== 'GenericPublicResourceRoutes/1' || !source
            || source.PrimaryBase?.replace(/\/+$/, '') !== current.primaryBase
            || source.BackupOrigin?.replace(/\/+$/, '') !== current.backupOrigin
            || source.TargetConfigHash !== data.TargetConfigHash) return false;
        const candidate = { tenant: current.tenant, storageOwnerTenant: source.StorageOwnerTenant,
          primaryBase: source.PrimaryBase, backupOrigin: source.BackupOrigin, publicBucket: source.PublicBucket,
          privateBucket: '', targetConfigHash: source.TargetConfigHash,
          aliasUrlRoutingProtocol: source.AliasUrlRoutingProtocol,
          aliasCandidates: source.AliasUrlRoutingProtocol === 'PublicSourceUrlRoutes/1'
            ? (source.AliasCandidates || []).map(row => plainBase(row.Origin, true)) : [],
          sourceMappings: (source.SourceMappings || []).map(row => ({ origin: row.Origin, pathPrefix: row.PathPrefix || '' })) };
        if (candidate.aliasCandidates.length > 50 || new Set(candidate.aliasCandidates).size !== candidate.aliasCandidates.length) return false;
        bindingSnapshot(candidate);
        binding = candidate; expires = now() + 60000; return true;
      } catch { return false; }
      finally { clearTimeout(timer); }
    })();
    bootstrap = run;
    try { const ready = await run;
      if (!ready && revision === generation && signature(context()) === id) { binding = null; expires = now() + 15000; }
      return ready;
    } finally { if (bootstrap === run) bootstrap = null; }
  }
  async function flush() {
    scheduled = false; const jobs = queue; queue = [];
    for (let start = 0; start < jobs.length; start += 100) {
      const slice = jobs.slice(start, start + 100);
      try { const routes = await router.resolveMany(slice.map(job => job.input));
        slice.forEach((job, index) => job.done(signature(context()) === job.context ? routes[index] : fallback(job.input))); }
      catch { slice.forEach(job => job.done(fallback(job.input))); }
    }
  }
  async function resolve(input) {
    // 只有明确公有输入才触发任何匿名解析；旧 Limit 缺失由调用者保持原兼容分支。
    if (!input || input.private !== false) return Object.freeze({ useBackup: false, url: '', primaryUrl: '', reason: 'ExplicitPublicRequired' });
    const id = signature(context());
    if (!await ensureBinding() || id !== signature(context())) return fallback(input);
    if (aliases.eligible(input)) {
      const revision = generation, route = await aliases.resolve(input);
      return revision === generation && id === signature(context()) ? route || fallback(input) : fallback(input);
    }
    return await new Promise(done => { queue.push({ input, done, context: id });
      if (!scheduled) { scheduled = true; queueMicrotask(flush); } });
  }
  const reportFailure = input => input?.private === false ? aliases.reportFailure(input) || router.reportFailure(input) : fallback({ private: true });
  return Object.freeze({ resolve,
    resolveMany(inputs) { return Promise.all(inputs.map(resolve)); },
    reportFailure,
    async resolveForNavigation(input) {
      const id = signature(context()), route = await resolve(input);
      if (id !== signature(context())) return fallback(input);
      if (!route.useBackup) return route;
      const revision = generation;
      if (!(route.expiresAt > now())) return fallback(input);
      // 新窗口无法监听跨域导航失败。打开前只做一次有界 HEAD，失败回原地址，不循环重试。
      const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 3000);
      try {
        const response = await fetchHead(route.url, { method: 'HEAD', credentials: 'omit', redirect: 'error', signal: controller.signal });
        if (id !== signature(context()) || revision !== generation || !(route.expiresAt > now())) return fallback(input);
        return response.ok ? route : reportFailure(input);
      } catch { return reportFailure(input); }
      finally { clearTimeout(timer); }
    },
    clear() { generation++; binding = null; bootstrap = null; expires = 0; router.clear(); aliases.clear(); }
  });
}

// 历史 Limit 缺失不是公开声明，不能据此新增匿名 NAS 访问。
function isExplicitPublicResource(metadata, configuredLimit) {
  return metadata && typeof metadata === 'object' && Object.hasOwn(metadata, 'Limit')
    ? metadata.Limit === false : configuredLimit === false;
}

/** 表单实例、租户、记录、字段及文件身份共同限定异步地址赋值。 */
function createPublicResourceAssignmentGuard({ getContext, contains }) {
  const pending = new Map(); let disposed = false;
  const current = ticket => {
    if (disposed || pending.get(ticket.key) !== ticket) return false;
    const context = getContext();
    return Object.keys(ticket.context).every(name => context[name] === ticket.context[name])
      && contains(ticket.path, ticket.fileId);
  };
  return Object.freeze({
    begin(key, path, fileId = null) {
      const ticket = { key, path, fileId, context: { ...getContext() }, route: null, fallbackUsed: false };
      pending.set(key, ticket); return ticket;
    },
    current,
    get(key) { return pending.get(key); },
    tickets() { return [...pending.values()]; },
    invalidate(key) { pending.delete(key); },
    clear() { pending.clear(); },
    dispose() { disposed = true; pending.clear(); }
  });
}

return createPublicResourceClient;
})();
// END GENERATED PUBLIC RESOURCE ROUTER

export function createMicroiV8(options = {}) {
  // 运行时配置可通过 createMicroiV8(options) 或 client.configure(next) 覆盖。
  let config = {
    apiBase: '',
    webBase: '',
    fileServer: '',
    fileServerBak: '',
    osClient: '',
    clientType: getUni() ? 'Mobile' : 'PC',
    did: '',
    didKey: 'microi_did',
    tokenKey: 'microi_token',
    userKey: 'microi_user',
    loginUrl: '',
    formQueryEngineKey: '',
    timeout: 30000,
    maxConcurrent: 0,
    appendOsClientQuery: false,
    authCodes: DEFAULT_AUTH_CODES,
    blockedAssetPattern: DEFAULT_BLOCKED_ASSET,
    translate: (message) => message,
    requestAdapter: null,
    onAuthExpired: null,
    toast: null,
    confirm: null,
    ...options
  };

  const storage = options.storage || createDefaultStorage();
  let runQueued = createQueue(config.maxConcurrent);
  let refreshTokenPromise = null;
  let tokenMaintenanceTimer = null;
  let stopBrowserResumeListeners = null;
  let contentSecurityBatchAvailable = null;
  let runtimeEndpointGeneration = 0;

  // 更新配置后立即刷新并发队列，保证 maxConcurrent 热更新生效。
  function configure(next = {}) {
    if (['apiBase','osClient','fileServer','fileServerBak'].some(key => Object.prototype.hasOwnProperty.call(next,key) && next[key] !== config[key])) {
      sdkPublicResourceEpoch++; sdkPublicResourceClient?.clear();
    }
    const contentSecurityContextChanged =
      (Object.prototype.hasOwnProperty.call(next, 'osClient') && next.osClient !== config.osClient)
      || (Object.prototype.hasOwnProperty.call(next, 'apiBase') && next.apiBase !== config.apiBase);
    if (contentSecurityContextChanged) runtimeEndpointGeneration += 1;
    config = { ...config, ...next };
    if (contentSecurityContextChanged) contentSecurityBatchAvailable = null;
    if (Object.prototype.hasOwnProperty.call(next, 'maxConcurrent')) {
      runQueued = createQueue(config.maxConcurrent);
    }
    return client;
  }

  function tr(message) {
    try {
      return config.translate ? config.translate(message) : message;
    } catch (e) {
      return message;
    }
  }

  function toast(message) {
    if (!message) return;
    const text = tr(message);
    if (typeof config.toast === 'function') return config.toast(text);
    return defaultToast(text);
  }

  function confirm(message) {
    if (typeof config.confirm === 'function') return config.confirm(tr(message));
    return defaultConfirm(tr(message));
  }

  function getToken() {
    return storage.get(config.tokenKey) || '';
  }

  function getDid() {
    if (config.did) return String(config.did);
    const stored = storage.get(config.didKey);
    if (stored) return String(stored);
    const prefix = String(config.clientType || 'Client').replace(/[^a-z0-9_-]/gi, '') || 'Client';
    const random = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
    const did = `${prefix}:${random}`;
    storage.set(config.didKey, did);
    return did;
  }

  function setToken(token) {
    const value = token || '';
    // 存储适配器可能吞掉写入异常；回读防止沿用旧 Token 却宣称登录成功。
    try {
      storage.set(config.tokenKey, value);
      if (getToken() !== value) throw authStorageError('Token');
    } catch (e) { throw authStorageError('Token'); }
  }

  function clearToken() {
    storage.remove(config.tokenKey);
    storage.remove(config.userKey);
  }

  function setUser(user) {
    const value = serializeUser(user);
    try {
      storage.set(config.userKey, value);
      if (serializeUser(storage.get(config.userKey)) !== value) throw authStorageError('User');
    } catch (e) { throw authStorageError('User'); }
  }

  function authStorageError(stage) {
    const error = new Error('无法保存登录状态，请重启小程序后重试。');
    error.Code = 'AUTH_STORAGE_FAILED';
    error.Stage = stage;
    return error;
  }

  function getUser() {
    return deserializeUser(storage.get(config.userKey));
  }

  function isAuthExpired(body, statusCode) {
    if (Number(statusCode) === 401) return true;
    const code = body && body.Code;
    return config.authCodes.indexOf(code) >= 0;
  }

  function readTokenClaims(token = getToken()) {
    try {
      const normalized = normalizeBearer(token);
      const parts = normalized.split('.');
      if (parts.length < 2) return null;
      const payload = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      if (typeof Buffer !== 'undefined') {
        return JSON.parse(Buffer.from(payload, 'base64').toString('utf-8'));
      }
      const padded = payload + '='.repeat((4 - payload.length % 4) % 4);
      const binary = atob(padded);
      const bytes = Array.from(binary, (char) => `%${char.charCodeAt(0).toString(16).padStart(2, '0')}`).join('');
      return JSON.parse(decodeURIComponent(bytes));
    } catch (e) {
      return null;
    }
  }

  function shouldRefreshToken(token = getToken()) {
    const claims = readTokenClaims(token);
    const expiresAt = Number(claims && claims.exp);
    if (!Number.isFinite(expiresAt) || expiresAt <= 0) return true;
    const issuedAt = Number(claims.MicroiTokenIssuedAt || claims.iat);
    const now = Math.floor(Date.now() / 1000);
    const lifetime = Number.isFinite(issuedAt) && issuedAt > 0 && expiresAt > issuedAt
      ? expiresAt - issuedAt
      : Math.max(0, expiresAt - now);
    const lead = Math.min(24 * 60 * 60, Math.max(5 * 60, Math.floor(lifetime / 10)));
    return expiresAt - now <= lead;
  }

  function isSameToken(left, right) {
    return normalizeBearer(left) === normalizeBearer(right);
  }

  function handleReturnedToken(headers, requestToken, authEnabled) {
    const auth = getHeaderValue(headers, 'authorization') || getHeaderValue(headers, 'token');
    const token = normalizeBearer(auth);
    if (!token) return;
    // 登录等匿名请求允许建立新会话；受保护请求只能续签自己发起时的会话。
    // 否则登录前的慢响应可能把刚登录得到的新 Token 覆盖回旧 Token。
    if (!authEnabled || isSameToken(getToken(), requestToken)) setToken(token);
  }

  function handleAuthExpired(body, requestToken) {
    // 该响应属于已经被替换的旧会话时，不得清理当前的新登录态。
    if (!isSameToken(getToken(), requestToken)) return false;
    clearToken();
    if (typeof config.onAuthExpired === 'function') {
      config.onAuthExpired(body, client);
    }
    return true;
  }

  // 所有相对地址默认走 apiBase，必要时自动追加 OsClient。
  function buildUrl(url) {
    let fullUrl = /^(https?:|data:|blob:|file:)/i.test(String(url || '')) ? String(url) : joinUrl(config.apiBase, url);
    if (config.appendOsClientQuery && config.osClient && fullUrl.indexOf('/apiengine/') < 0) {
      fullUrl = appendQuery(fullUrl, 'OsClient', config.osClient);
    }
    return fullUrl;
  }

  // 普通请求统一携带 osclient、Token 与 Authorization，减少各项目重复拼装。
  function buildHeaders(options = {}) {
    const token = options.auth === false ? '' : getToken();
    const headers = {
      'Content-Type': 'application/json',
      ...(options.header || {}),
      ...(options.headers || {})
    };
    if (config.osClient) setSingletonHeader(headers, 'osclient', config.osClient);
    const did = getDid();
    if (did) setSingletonHeader(headers, 'did', did);
    if (token) {
      setSingletonHeader(headers, 'Token', token);
      setSingletonHeader(headers, 'Authorization', `Bearer ${token}`);
    }
    if (options.apiEngine || isApiEngineRequestUrl(options.url || options.path)) {
      headers.apiengine = '1';
    }
    return headers;
  }

  function buildUploadHeaders(options = {}) {
    const headers = buildHeaders(options);
    Object.keys(headers).forEach((key) => {
      if (String(key).toLowerCase() === 'content-type') delete headers[key];
    });
    return headers;
  }

  // 请求核心：优先走自定义适配器，其次 uni.request，最后回退 fetch。
  async function request(options = {}) {
    const method = String(options.method || 'POST').toUpperCase();
    let fullUrl = buildUrl(options.url || options.path || '');
    const authEnabled = options.auth !== false;
    const requestToken = authEnabled || options.sessionBound === true ? getToken() : '';
    const requestEndpointGeneration = runtimeEndpointGeneration;
    const headers = buildHeaders(options);
    const data = options.data === undefined ? {} : options.data;
    const timeout = options.timeout || config.timeout;

    const perform = async () => {
      let response;
      if (typeof config.requestAdapter === 'function') {
        response = await config.requestAdapter({ ...options, url: fullUrl, method, data, header: headers, headers, timeout });
      } else {
        const runtimeUni = getUni();
        if (runtimeUni && typeof runtimeUni.request === 'function') {
          response = await new Promise((resolve, reject) => {
            runtimeUni.request({
              url: fullUrl,
              method,
              data,
              header: headers,
              timeout,
              success: resolve,
              fail: reject
            });
          });
        } else if (typeof fetch === 'function') {
          if ((method === 'GET' || method === 'HEAD') && data && typeof data === 'object') {
            fullUrl = appendQueryObject(fullUrl, data);
          }
          const timer = createFetchTimeout(timeout);
          try {
            const fetchOptions = {
              method,
              headers,
              signal: timer.signal
            };
            if (method !== 'GET' && method !== 'HEAD') fetchOptions.body = typeof data === 'string' ? data : JSON.stringify(data || {});
            const res = await fetch(fullUrl, fetchOptions);
            const text = await res.text();
            const resultData = parseMaybeJson(text, text);
            const resultHeaders = {};
            res.headers.forEach((value, key) => { resultHeaders[key] = value; });
            response = { statusCode: res.status, data: resultData, header: resultHeaders, headers: resultHeaders };
          } catch (error) {
            if (timer.didTimeout && timer.didTimeout()) {
              const timeoutError = new Error(`请求在 ${Number(timeout) / 1000} 秒后超时。服务器可能仍在处理，请先查询原任务状态。`);
              timeoutError.name = 'TimeoutError';
              timeoutError.code = 'MICROI_HTTP_TIMEOUT';
              timeoutError.timeout = Number(timeout);
              throw timeoutError;
            }
            throw error;
          } finally {
            if (typeof timer.cleanup === 'function') timer.cleanup();
          }
        } else {
          throw new Error('未找到 MicroiV8 请求适配器。');
        }
      }

      const statusCode = response.statusCode || response.status || 200;
      const body = response.data === undefined ? response.body : response.data;
      const headersReturned = response.header || response.headers || {};

      // 用户切换 ApiBase/OsClient 后，旧平台的迟到响应不能再写入 Token 或业务状态。
      if (requestEndpointGeneration !== runtimeEndpointGeneration) {
        const staleEndpointError = new Error('请求所属平台已切换，已忽略旧平台响应。');
        staleEndpointError.Code = 'RUNTIME_ENDPOINT_CHANGED';
        throw staleEndpointError;
      }

      if (authEnabled && isAuthExpired(body, statusCode)) {
        const expiredCurrentSession = handleAuthExpired(body, requestToken);
        // 登录前发出的旧请求可以正常失败，但不能弹过期框、跳登录或清理新 Token。
        if (!expiredCurrentSession) throw body || new Error('旧登录会话已失效');
        if (options.silentError !== true) toast((body && body.Msg) || '登录已过期');
        throw body || new Error('登录已过期');
      }

      handleReturnedToken(headersReturned, requestToken, authEnabled || options.sessionBound === true);

      if (statusCode >= 400) {
        const error = body || new Error(`请求失败: ${statusCode}`);
        if (options.silentError !== true) toast((body && body.Msg) || `请求失败: ${statusCode}`);
        throw error;
      }

      if (options.checkCode && body && body.Code !== 1) {
        if (options.silentError !== true) toast(body.Msg || '请求失败');
        throw body;
      }

      return body;
    };

    return runQueued(perform);
  }

  function get(url, data = {}, options = {}) {
    return request({ ...options, url, data, method: 'GET' });
  }

  function post(url, data = {}, options = {}) {
    return request({ ...options, url, data, method: 'POST' });
  }

  async function refreshToken() {
    if (refreshTokenPromise) return refreshTokenPromise;
    const oldToken = getToken();
    if (!oldToken) return { Code: 1001, Msg: '请求未携带Token，请重新登录。' };

    refreshTokenPromise = request({
      url: '/api/SysUser/refreshToken',
      method: 'POST',
      auth: false,
      // 续签只能更新发起时的会话，避免慢响应覆盖主动登录或恢复已退出的会话。
      sessionBound: true,
      checkCode: false,
      silentError: true,
      headers: {
        Authorization: `Bearer ${normalizeBearer(oldToken)}`,
        Token: normalizeBearer(oldToken)
      },
      data: {
        authorization: normalizeBearer(oldToken),
        OsClient: config.osClient || undefined,
        _ClientType: config.clientType || undefined
      }
    }).then((result) => {
      if (result && result.Code !== 1 && isAuthExpired(result)) {
        handleAuthExpired(result, oldToken);
      }
      return result;
    }).finally(() => {
      refreshTokenPromise = null;
    });
    return refreshTokenPromise;
  }

  async function resumeAuthSession(force = false) {
    const token = getToken();
    if (!token) return { Code: 1001, Msg: '请求未携带Token，请重新登录。' };
    if (!force && !shouldRefreshToken(token)) return { Code: 1, Data: { Refreshed: false } };
    return refreshToken();
  }

  function stopTokenMaintenance() {
    if (tokenMaintenanceTimer) {
      clearInterval(tokenMaintenanceTimer);
      tokenMaintenanceTimer = null;
    }
    if (typeof stopBrowserResumeListeners === 'function') {
      stopBrowserResumeListeners();
      stopBrowserResumeListeners = null;
    }
  }

  function startTokenMaintenance(options = {}) {
    stopTokenMaintenance();
    const intervalMs = Math.max(60 * 1000, Number(options.intervalMs || 60 * 1000));
    const maintain = () => { void resumeAuthSession(false); };
    tokenMaintenanceTimer = setInterval(maintain, intervalMs);
    if (hasWindow()) {
      const onResume = () => {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
        maintain();
      };
      document.addEventListener('visibilitychange', onResume);
      window.addEventListener('focus', onResume);
      window.addEventListener('pageshow', onResume);
      stopBrowserResumeListeners = () => {
        document.removeEventListener('visibilitychange', onResume);
        window.removeEventListener('focus', onResume);
        window.removeEventListener('pageshow', onResume);
      };
    }
    maintain();
    return stopTokenMaintenance;
  }

  // 资源地址统一过滤占位图，并兼容 HDFS 私有文件、FileServer 和绝对地址。
  // Public media selection is asynchronous. assetUrl remains a synchronous legacy API.
  let sdkPublicResourceClient = null;
  let sdkPublicResourceEpoch = 0;
  function sdkPublicMetadata(value, path, depth = 0) {
    if (depth > 8 || value == null) return null;
    if (typeof value === 'string' && /^[\[{]/.test(value.trim())) {
      try { return sdkPublicMetadata(JSON.parse(value), path, depth + 1); } catch { return null; }
    }
    if (Array.isArray(value)) {
      for (const entry of value) { const selected = sdkPublicMetadata(entry, path, depth + 1); if (selected) return selected; }
      return null;
    }
    return typeof value === 'object' && extractUploadPath(value) === path ? value : null;
  }
  function sdkPublicInputAllowed(value, options = {}) {
    const path = extractUploadPath(value), meta = sdkPublicMetadata(value, path);
    if (options.private === true || (meta && (
      (Object.prototype.hasOwnProperty.call(meta, 'Limit') && meta.Limit !== false)
      || meta.Private === true || meta.IsPrivate === true || meta.Public === false))) return false;
    return options.private === false || meta?.Limit === false || meta?.Public === true;
  }
  function sdkPublicContext() {
    return { tenant: config.osClient, primaryBase: config.fileServer || '',
      backupOrigin: config.fileServerBak || client.SysConfig?.FileServerBak || '' };
  }
  function sdkPublicIdentity() {
    return JSON.stringify([sdkPublicResourceEpoch, config.apiBase, sdkPublicContext()]);
  }
  function getSdkPublicResourceClient() {
    if (!sdkPublicResourceClient) sdkPublicResourceClient = createSdkPublicResourceClient({
      getContext: sdkPublicContext,
      post: data => apiEngineRun('mci-file-resource-public-url', data, { checkCode: false, silentError: true, timeout: 5000 })
    });
    return sdkPublicResourceClient;
  }
  async function resolvePublicResource(value, options = {}) {
    const path = extractUploadPath(value);
    if (!path || isBlockedAsset(path) || !sdkPublicInputAllowed(value, options))
      return { useBackup: false, url: '', primaryUrl: '', reason: 'ExplicitPublicRequired' };
    // Local files and API-owned protected/runtime endpoints keep their existing transport.
    if (/^(?:data:|blob:|file:|\.?\/static\/)/i.test(path) || /^\/?(?:file\/|micro-app\/v3(?:\/|$))/i.test(path))
      return { useBackup: false, url: assetUrl(value), primaryUrl: assetUrl(value), reason: 'LocalOrApiResource' };
    const identity = sdkPublicIdentity(), publicClient = getSdkPublicResourceClient();
    const route = options.navigation === true
      ? await publicClient.resolveForNavigation({ path, private: false })
      : await publicClient.resolve({ path, private: false });
    // The portable SDK also binds the API base, which is not a public storage binding field.
    return identity === sdkPublicIdentity() ? route
      : { useBackup: false, url: '', primaryUrl: '', reason: 'ClientContextChanged' };
  }
  function reportPublicResourceFailure(value, options = {}) {
    if (!sdkPublicInputAllowed(value, options)) return { useBackup: false, url: '', primaryUrl: '', reason: 'ExplicitPublicRequired' };
    const path = extractUploadPath(value);
    return sdkPublicResourceClient?.reportFailure({ path, private: false })
      || { useBackup: false, url: assetUrl(value), primaryUrl: assetUrl(value), reason: 'PrimaryFallback' };
  }

  function assetUrl(value) {
    const picked = extractUploadPath(value);
    if (!picked || isBlockedAsset(picked)) return '';
    if (/^(https?:|data:|blob:|file:)/i.test(picked)) return picked;
    if (isLocalPackagedAsset(picked)) return picked;
    if (/^\/?file\//i.test(picked) || /^\/?micro-app\/v3(?:\/|$)/i.test(picked)) {
      return joinUrl(config.apiBase, picked);
    }
    if (/^\//.test(picked) || /^[a-z0-9_-]+\//i.test(picked)) return joinUrl(config.fileServer || config.apiBase, picked);
    return picked;
  }

  function isBlockedAsset(value) {
    return config.blockedAssetPattern ? config.blockedAssetPattern.test(String(value || '')) : false;
  }

  function hasPrivateFileAccessContext(options = {}) {
    const resourceKind = String(options.resourceKind || options.ResourceKind || 'FormField').trim();
    const resourceId = String(options.resourceId || options.ResourceId || '').trim();
    const formEngineKey = String(options.formEngineKey || options.FormEngineKey || '').trim();
    const formDataId = String(options.formDataId || options.FormDataId || '').trim();
    const fieldId = String(options.fieldId || options.FieldId || '').trim();
    const sysMenuId = String(options.sysMenuId || options.SysMenuId || options.menuId || options.MenuId || '').trim();
    const formFieldReady = Boolean(formEngineKey && formDataId && fieldId && sysMenuId);

    if (resourceKind === 'UserAvatar' || resourceKind === 'MenuImportTemplate' || resourceKind === 'DeptImportTemplate') {
      return Boolean(resourceId);
    }
    if (resourceKind === 'FileManagerObject') return Boolean(resourceId && sysMenuId);
    if (resourceKind === 'FormFieldDerivedPreview') {
      return formFieldReady && Boolean(options.originalFilePathName || options.OriginalFilePathName);
    }
    return resourceKind === 'FormField' && formFieldReady;
  }

  async function resolveFileUrl(filePathName, options = {}) {
    const path = extractUploadPath(filePathName);
    if (!path || isBlockedAsset(path)) return '';
    if (sdkPublicInputAllowed(filePathName, options)) return (await resolvePublicResource(filePathName, options)).url;
    if (/^(https?:|blob:|data:|file:)/i.test(path)) return assetUrl(path);
    // 文件实际私有标记和私有字段上下文优先，禁止因字段曾改为公有而错误降级 CDN。
    const privateAccess = options.private === true || hasPrivateUploadFlag(filePathName);
    if (isLocalPackagedAsset(path) || (!privateAccess && (options.private === false || hasPublicUploadFlag(filePathName) || isKnownPublicUploadPath(path)))) {
      return assetUrl(path);
    }
    // 私有对象没有权威资源上下文时在客户端直接失败关闭，避免向签名接口发送
    // 裸路径；新建且尚未持久化的表单仍使用上传组件保留的本地临时地址预览。
    if (!hasPrivateFileAccessContext(options)) return '';

    async function requestPrivateFileUrl() {
      try {
        const body = await apiEngineRun('platform-private-file-url', {
          OsClient: config.osClient,
          FilePathName: path,
          FormEngineKey: options.formEngineKey || options.FormEngineKey,
          FormDataId: options.formDataId || options.FormDataId,
          FieldId: options.fieldId || options.FieldId,
          SysMenuId: options.sysMenuId || options.SysMenuId || options.menuId || options.MenuId,
          ResourceKind: options.resourceKind || options.ResourceKind,
          ResourceId: options.resourceId || options.ResourceId,
          OriginalFilePathName: options.originalFilePathName || options.OriginalFilePathName,
          _TableChildAuth: options.tableChildAuth || options._TableChildAuth,
          HDFS: options.hdfs || options.HDFS
        }, {
          checkCode: false,
          silentError: true
        });
        if (body && body.Code === 1 && body.Data) return normalizeFileUrlData(body.Data, assetUrl, path);
      } catch (e) {}
      return '';
    }

    // 普通表单上传默认位于私有桶。签发失败时必须保持失败关闭，不能把同一路径
    // 改拼到公有 FileServer；否则既会产生无效图片请求，也可能绕过记录级授权边界。
    return (await requestPrivateFileUrl()) || '';
  }

  function isWeChatMiniProgramRuntime() {
    let matched = false;
    // #ifdef MP-WEIXIN
    matched = true;
    // #endif
    return matched || (typeof wx !== 'undefined' && wx && typeof wx.login === 'function');
  }

  async function getWeChatContentSecurityLoginCode() {
    const runtimeUni = getUni();
    if (!runtimeUni || typeof runtimeUni.login !== 'function') {
      throw { Code: 0, Msg: '内容安全检测暂不可用，请稍后重试。' };
    }
    const result = await new Promise((resolve, reject) => {
      runtimeUni.login({ provider: 'weixin', success: resolve, fail: reject });
    });
    if (!result || !result.code) {
      throw { Code: 0, Msg: '内容安全检测暂不可用，请稍后重试。' };
    }
    return result.code;
  }

  async function createContentSecurityUploadSession() {
    const loginCode = await getWeChatContentSecurityLoginCode();
    const result = await apiEngineRun('mci-wechat-content-status-batch', {
      Action: 'CreateUploadSession',
      ContentSecurityLoginCode: loginCode
    }, { checkCode: false, silentError: true });
    const sessionId = String(result && result.Data && result.Data.SessionId || '');
    if (!result || Number(result.Code) !== 1 || !/^[a-fA-F0-9]{32}$/.test(sessionId)) {
      throw { Code: result && result.Code, Msg: result && result.Msg, ContentSecuritySessionUnavailable: true };
    }
    return sessionId;
  }

  const CONTENT_SECURITY_BATCH_ENGINE = 'mci-wechat-content-status-batch';

  async function getImageContentSecurityPolicy() {
    const result = await apiEngineRun(CONTENT_SECURITY_BATCH_ENGINE, {
      Action: 'Policy'
    }, { checkCode: false, silentError: true });
    // 旧接口尚无 Policy 动作时保留强制审核；读取失败不能被当作管理员关闭。
    const message = String(result && result.Msg || '');
    if (result && Number(result.Code) === 0 &&
      ['不支持的微信内容安全动作。', '接口引擎不存在'].includes(message)) return true;
    if (result && Number(result.Code) === 2 && /NoExistData/i.test(message)) return true;
    const enabled = result && result.Data && result.Data.ImageContentSecurityEnabled;
    if (!result || Number(result.Code) !== 1 || typeof enabled !== 'boolean') {
      throw result || { Code: 0, Msg: '图片安全校验配置读取失败，请稍后重试。' };
    }
    return enabled;
  }
  const CONTENT_SECURITY_TERMINAL = new Set(['Passed', 'Rejected', 'Error', 'Timeout', 'Cancelled']);

  function contentSecurityError(status) {
    if (status === 'Rejected') {
      return { Code: 0, Status: status, Msg: '你发布的内容含违规信息，请修改后重试。' };
    }
    if (status === 'Timeout') {
      return { Code: 0, Status: status, Msg: '内容安全检测超时，请删除后重试。' };
    }
    if (status === 'Cancelled') {
      return { Code: 0, Status: status, Cancelled: true, Msg: '内容安全检测已取消。' };
    }
    return { Code: 0, Status: status || 'Error', Msg: '内容安全检测暂不可用，请稍后重试。' };
  }

  function contentSecurityCancelled(options = {}) {
    try {
      return typeof options.isCancelled === 'function' && options.isCancelled() === true;
    } catch (error) {
      return true;
    }
  }

  function waitMilliseconds(milliseconds) {
    const delay = Math.max(0, Number(milliseconds || 0));
    return delay > 0 ? new Promise((resolve) => setTimeout(resolve, delay)) : Promise.resolve();
  }

  function normalizeContentSecurityStatusItems(items, reviewIds) {
    const allowed = new Set(reviewIds);
    const normalized = [];
    const source = items && typeof items.length === 'number' ? items : [];
    for (let index = 0; index < source.length; index += 1) {
      const item = source[index] || {};
      const reviewId = String(item.ReviewId || '');
      if (!allowed.has(reviewId)) continue;
      const status = String(item.Status || 'Error');
      normalized.push({ ReviewId: reviewId, Status: status });
    }
    return normalized;
  }

  async function getContentSecurityStatuses(reviewIds) {
    if (contentSecurityBatchAvailable !== false) {
      try {
        const items = [];
        let nextPollAfterMs = 0;
        for (let offset = 0; offset < reviewIds.length; offset += 20) {
          const chunk = reviewIds.slice(offset, offset + 20);
          const batch = await apiEngineRun(CONTENT_SECURITY_BATCH_ENGINE, {
            ReviewIds: chunk
          }, { checkCode: false, silentError: true });
          if (!batch || Number(batch.Code) !== 1 || !batch.Data || !batch.Data.Items) {
            throw {
              Code: batch && batch.Code,
              Msg: (batch && batch.Msg) || '批量审核状态接口不可用',
              ContentSecurityBatchUnavailable: true
            };
          }
          items.push(...normalizeContentSecurityStatusItems(batch.Data.Items, chunk));
          nextPollAfterMs = Math.max(nextPollAfterMs, Number(batch.Data.NextPollAfterMs || 0));
        }
        contentSecurityBatchAvailable = true;
        return { Items: items, NextPollAfterMs: nextPollAfterMs };
      } catch (error) {
        // Authentication failures must stop immediately instead of causing another request to the legacy endpoint.
        if (isAuthExpired(error)) throw error;
        // 网络错误由有限重试策略处理，避免一次失败就扇出为 N 个旧状态请求。
        if (!error || error.ContentSecurityBatchUnavailable !== true) throw error;
        // 兼容应用包尚未升级的租户。本会话后续直接使用旧状态端点，避免每轮重复探测不存在的引擎。
        contentSecurityBatchAvailable = false;
      }
    }

    const legacyItems = await Promise.all(reviewIds.map(async (reviewId) => {
      const result = await post('/api/WeChatContentSecurity/Status', {
        OsClient: config.osClient,
        ReviewId: reviewId
      }, { checkCode: false, silentError: true });
      if (!result || Number(result.Code) !== 1) throw result || contentSecurityError('Error');
      return {
        ReviewId: reviewId,
        Status: String((result.Data && result.Data.Status) || 'Error')
      };
    }));
    return { Items: legacyItems, NextPollAfterMs: 0 };
  }

  async function waitForContentSecurityBatch(reviewIds, options = {}) {
    const uniqueIds = [];
    const seen = new Set();
    const source = reviewIds && typeof reviewIds.length === 'number' ? reviewIds : [];
    for (let index = 0; index < source.length; index += 1) {
      const reviewId = String(source[index] || '');
      if (!reviewId || seen.has(reviewId)) continue;
      seen.add(reviewId);
      uniqueIds.push(reviewId);
    }
    if (!uniqueIds.length) return { Items: [], PendingCount: 0 };

    const configuredAttempts = Number(options.contentSecurityPollAttempts || 8);
    const attempts = Math.min(12, Math.max(1, Number.isFinite(configuredAttempts) ? configuredAttempts : 8));
    const configuredTimeout = Number(options.contentSecurityTimeout || 25000);
    const timeout = Math.min(60000, Math.max(3000, Number.isFinite(configuredTimeout) ? configuredTimeout : 25000));
    const configuredInterval = Number(options.contentSecurityPollInterval || 0);
    const fixedInterval = Number.isFinite(configuredInterval) && configuredInterval > 0
      ? Math.min(5000, Math.max(300, configuredInterval))
      : 0;
    const backoff = [700, 1000, 1500, 2000, 3000, 5000];
    const startedAt = Date.now();
    const pending = new Set(uniqueIds);
    const completed = {};
    let consecutiveFailures = 0;
    let nextPollAfterMs = 0;

    const removeCancelledReviews = () => {
      for (const reviewId of Array.from(pending)) {
        let cancelled = false;
        try {
          cancelled = typeof options.isReviewCancelled === 'function'
            && options.isReviewCancelled(reviewId) === true;
        } catch (error) {
          cancelled = true;
        }
        if (cancelled) {
          completed[reviewId] = { ReviewId: reviewId, Status: 'Cancelled' };
          pending.delete(reviewId);
        }
      }
    };

    for (let attempt = 0; attempt < attempts && pending.size > 0; attempt += 1) {
      if (contentSecurityCancelled(options)) throw contentSecurityError('Cancelled');
      removeCancelledReviews();
      if (!pending.size) break;

      const clientBackoff = backoff[Math.min(attempt, backoff.length - 1)];
      const delay = fixedInterval || Math.max(clientBackoff, nextPollAfterMs || 0);
      if (Date.now() - startedAt + delay >= timeout) break;
      await waitMilliseconds(delay);
      if (contentSecurityCancelled(options)) throw contentSecurityError('Cancelled');
      removeCancelledReviews();
      if (!pending.size) break;

      let response;
      try {
        response = await getContentSecurityStatuses(Array.from(pending));
        consecutiveFailures = 0;
      } catch (error) {
        consecutiveFailures += 1;
        if (consecutiveFailures >= 2) throw error || contentSecurityError('Error');
        continue;
      }

      const returned = new Set();
      const items = response.Items || [];
      for (let index = 0; index < items.length; index += 1) {
        const item = items[index] || {};
        const reviewId = String(item.ReviewId || '');
        if (!pending.has(reviewId)) continue;
        returned.add(reviewId);
        const status = String(item.Status || 'Error');
        if (CONTENT_SECURITY_TERMINAL.has(status)) {
          completed[reviewId] = { ReviewId: reviewId, Status: status };
          pending.delete(reviewId);
        }
      }
      // 接口对已请求 Id 缺少返回值时失败关闭，不能让异常数据永久停在 Pending。
      for (const reviewId of Array.from(pending)) {
        if (!returned.has(reviewId)) {
          completed[reviewId] = { ReviewId: reviewId, Status: 'Error' };
          pending.delete(reviewId);
        }
      }
      const suggestedDelay = Number(response.NextPollAfterMs || 0);
      nextPollAfterMs = Number.isFinite(suggestedDelay) && suggestedDelay > 0
        ? Math.min(5000, Math.max(300, suggestedDelay))
        : 0;
    }

    // 页面短轮询结束不代表服务端审核超时。异步提交保留 Pending 和审核编号，
    // 由后续查询/回调确认终态；原有等待审核后返回的调用仍按 Timeout 失败关闭。
    const preservePending = options.deferContentSecurityReview === true;
    for (const reviewId of Array.from(pending)) {
      completed[reviewId] = { ReviewId: reviewId, Status: preservePending ? 'Pending' : 'Timeout' };
    }
    return {
      Items: uniqueIds.map((reviewId) => completed[reviewId] || { ReviewId: reviewId, Status: 'Error' }),
      PendingCount: preservePending ? pending.size : 0
    };
  }

  async function waitForContentSecurity(reviewId, options = {}) {
    const result = await waitForContentSecurityBatch([reviewId], options);
    const reviewed = result.Items[0] || { ReviewId: reviewId, Status: 'Error' };
    if (reviewed.Status === 'Passed') return reviewed;
    throw contentSecurityError(reviewed.Status);
  }

  function isImageUpload(filePath, options = {}) {
    if (options.preview === false) return false;
    if (options.preview === true) return true;
    const file = pickUploadFileLike(options.file);
    if (file && /^image\//i.test(String(file.type || ''))) return true;
    const name = String(options.fileName || (file && file.name) || filePath || '');
    return /\.(?:jpe?g|png|gif|bmp|webp)(?:$|[?#])/i.test(name);
  }

  function isContentSecurityImageUpload(filePath, options = {}) {
    // preview=false 只表示保留文件原件，不能让文件控件选择的图片脱离审核开关。
    return isImageUpload(filePath, { ...options, preview: options.preview === true ? true : undefined });
  }

  async function compressClientImage(filePath, options = {}) {
    const runtimeUni = getUni();
    if (!isWeChatMiniProgramRuntime() || options.clientCompress === false ||
      !runtimeUni || typeof runtimeUni.compressImage !== 'function' ||
      !isImageUpload(filePath, options) || /\.gif(?:$|[?#])/i.test(String(filePath || ''))) {
      return { filePath, compressed: false };
    }
    // uni.chooseMedia 返回的是带 size/tempFilePath 的普通对象，并不是 Blob；压缩阈值也要读取该对象。
    const file = pickUploadFileLike(options.file) ||
      (options.file && typeof options.file === 'object' ? options.file : {});
    const threshold = Math.max(100, Number(options.clientCompressThresholdKb || 500)) * 1024;
    const size = Number(file.size || options.fileSize || 0);
    if (size > 0 && size <= threshold) return { filePath, compressed: false };
    try {
      const result = await new Promise((resolve, reject) => runtimeUni.compressImage({
        src: filePath,
        quality: Math.min(95, Math.max(50, Number(options.clientCompressQuality || 82))),
        success: resolve,
        fail: reject
      }));
      const compressedPath = String(result && result.tempFilePath || '');
      return compressedPath ? { filePath: compressedPath, compressed: compressedPath !== filePath } : { filePath, compressed: false };
    } catch (error) {
      // 压缩是传输优化，失败时回退原图；安全审核仍由后端强制执行。
      return { filePath, compressed: false };
    }
  }

  // 文件上传同时支持 uni.uploadFile 与浏览器 fetch/FormData。
  async function uploadFileInternal(filePath, options = {}, deferContentSecurity = false, imageSecurityPolicy) {
    const runtimeUni = getUni();
    const action = options.action || (options.anonymous ? 'UniappUploadAnonymous' : 'UniappUpload');
    const rawFormData = options.formData || {};
    const uploadData = {
      ...rawFormData,
      ...buildFormFieldUploadData(options),
      OsClient: config.osClient,
      Limit: options.limit === false ? 'false' : 'true',
      Preview: options.preview === false ? 'false' : 'true',
      Multiple: options.multiple ? 'true' : 'false'
    };
    uploadData.Path = normalizeInteractiveUploadPath(
      options.path || uploadData.Path || uploadData.path || (options.preview === false ? 'file' : 'img'),
      options,
      action
    );
    delete uploadData.path;

    const isWeChatImage = isWeChatMiniProgramRuntime() && options.contentSecurity !== false && isContentSecurityImageUpload(filePath, options);
    const securityEnabled = isWeChatImage && (typeof imageSecurityPolicy === 'boolean'
      ? imageSecurityPolicy : await getImageContentSecurityPolicy());
    const requiresContentSecurity = isWeChatImage && securityEnabled;
    // 关闭审核也经过服务端受控上传：服务端重新读取开关，客户端不能伪造关闭。
    const ordinaryImageUpload = isWeChatImage && !securityEnabled;
    const useV8ContentSecurityUpload = ordinaryImageUpload || (requiresContentSecurity && !!options.contentSecuritySessionId);
    if (ordinaryImageUpload) uploadData.Action = 'Upload';
    if (requiresContentSecurity) {
      uploadData.ContentSecurityRequired = 'true';
      uploadData.ContentSecurityScene = String(options.contentSecurityScene || 1);
      if (options.contentSecuritySessionId) {
        uploadData.ContentSecuritySessionId = String(options.contentSecuritySessionId);
        uploadData.Action = 'Upload';
      } else {
        uploadData.ContentSecurityLoginCode = await getWeChatContentSecurityLoginCode();
      }
      if (options.clientImageCompressed === true) uploadData.ClientImageCompressed = 'true';
    }
    const uploadUrl = options.url || (useV8ContentSecurityUpload
      ? `/apiengine/${CONTENT_SECURITY_BATCH_ENGINE}`
      : `/api/HDFS/${action}`);

    let body;
    const fetchSource = pickUploadFileSource(filePath, options);
    const canFetchUpload = typeof fetch === 'function' && typeof FormData !== 'undefined' &&
      (!!pickUploadFileLike(options.file) || !!pickUploadFileLike(filePath) || /^(blob:|data:)/i.test(fetchSource));
    const uploadByFetch = async () => {
      const picked = await resolveFetchUploadFile(filePath, options);
      const file = picked.file;
      if (!file) throw new Error('未提供上传文件。');
      const formData = new FormData();
      Object.keys(uploadData).forEach((key) => formData.append(key, uploadData[key]));
      formData.append(options.name || 'file', file, picked.name || (file && file.name) || 'file');
      const res = await fetch(buildUrl(uploadUrl), {
        method: 'POST',
        headers: buildUploadHeaders({ ...options, headers: options.headers || {} }),
        body: formData
      });
      const text = await res.text();
      return parseMaybeJson(text, text);
    };

    if (options.preferFetch === true && canFetchUpload) {
      try {
        body = await uploadByFetch();
      } catch (e) {
        if (!(runtimeUni && typeof runtimeUni.uploadFile === 'function')) throw e;
      }
    }
    if (!body) {
      if (runtimeUni && typeof runtimeUni.uploadFile === 'function') {
        try {
          body = await new Promise((resolve, reject) => {
            runtimeUni.uploadFile({
              url: buildUrl(uploadUrl),
              filePath,
              name: options.name || 'file',
              header: buildUploadHeaders({ ...options, headers: options.headers || {} }),
              formData: uploadData,
              success: (res) => resolve(parseMaybeJson(res.data, res.data)),
              fail: reject
            });
          });
        } catch (e) {
          if (!canFetchUpload) throw e;
          body = await uploadByFetch();
        }
      } else if (canFetchUpload) {
        body = await uploadByFetch();
      } else {
        throw new Error('未找到 MicroiV8 上传适配器。');
      }
    }

    if (!body || body.Code !== 1) {
      if (options.silentError !== true) toast((body && body.Msg) || '上传失败');
      throw body || new Error('上传失败');
    }

    const data = normalizeUploadData(body);
    if (!data.Path) {
      const error = { Code: 0, Msg: '上传返回文件路径为空' };
      if (options.silentError !== true) toast(error.Msg);
      throw error;
    }
    if (requiresContentSecurity && data.ContentSecurityEnabled !== false) {
      if (!data.ContentSecurityReviewId || !['Pending', 'Passed', 'Rejected', 'Error'].includes(data.ContentSecurityStatus)) {
        const error = { Code: 0, Msg: '内容安全检测暂不可用，请稍后重试。' };
        if (options.silentError !== true) toast(error.Msg);
        throw error;
      }
      if (data.ContentSecurityStatus === 'Rejected') throw contentSecurityError('Rejected');
      if (data.ContentSecurityStatus === 'Error') throw contentSecurityError('Error');
      try {
        if (!deferContentSecurity && data.ContentSecurityStatus !== 'Passed') {
          const reviewed = await waitForContentSecurity(data.ContentSecurityReviewId, options);
          data.ContentSecurityStatus = reviewed.Status;
        }
      } catch (error) {
        if (options.silentError !== true) toast((error && (error.Msg || error.message)) || '内容安全检测失败');
        throw error;
      }
    }
    if (!data.Url && options.resolveUrl !== false) data.Url = await resolveFileUrl(data.Path);
    return { ...body, Data: data };
  }

  function uploadFile(filePath, options = {}) {
    return uploadFileInternal(filePath, options, false);
  }

  function notifyUploadItem(options, payload) {
    try {
      if (typeof options.onItemChange === 'function') options.onItemChange(payload);
    } catch (error) {}
  }

  async function uploadFiles(files, options = {}) {
    const source = files && typeof files.length === 'number' ? files : [];
    const entries = [];
    for (let index = 0; index < source.length; index += 1) {
      const item = source[index];
      const filePath = typeof item === 'string'
        ? item
        : String((item && (item.filePath || item.tempFilePath || item.path)) || '');
      entries.push({
        index,
        filePath,
        file: typeof item === 'object' ? (item.file || item) : null,
        fileName: typeof item === 'object' ? (item.fileName || item.name || '') : ''
      });
    }
    if (!entries.length) return [];

    let contentSecuritySessionId = String(options.contentSecuritySessionId || '');
    const hasWeChatImages = isWeChatMiniProgramRuntime() && options.contentSecurity !== false &&
      entries.some((entry) => isContentSecurityImageUpload(entry.filePath, { ...options, file: entry.file, fileName: entry.fileName }));
    const imageSecurityPolicy = hasWeChatImages ? await getImageContentSecurityPolicy() : false;
    if (hasWeChatImages && imageSecurityPolicy && !contentSecuritySessionId) {
      try {
        // 同一批图片只执行一次 wx.login 和 jscode2session；旧后端不支持时自动退回逐图 code。
        contentSecuritySessionId = await createContentSecurityUploadSession();
      } catch (error) {
        if (!error || error.ContentSecuritySessionUnavailable !== true) throw error;
      }
    }

    const requestedConcurrency = Number(options.concurrency || 3);
    const concurrency = Math.min(3, Math.max(1,
      Number.isFinite(requestedConcurrency) ? Math.floor(requestedConcurrency) : 3));
    const outcomes = new Array(entries.length);
    const pending = [];
    const reviewIndexes = {};
    let cursor = 0;

    const isItemCancelled = (index) => {
      if (contentSecurityCancelled(options)) return true;
      try {
        return typeof options.isItemCancelled === 'function' && options.isItemCancelled(index) === true;
      } catch (error) {
        return true;
      }
    };

    const worker = async () => {
      while (cursor < entries.length) {
        const entry = entries[cursor];
        cursor += 1;
        if (isItemCancelled(entry.index)) {
          outcomes[entry.index] = { Code: 0, Error: contentSecurityError('Cancelled') };
          continue;
        }
        notifyUploadItem(options, { Index: entry.index, Status: 'uploading' });
        try {
          const prepared = await compressClientImage(entry.filePath, {
            ...options,
            file: entry.file,
            fileName: entry.fileName || options.fileName
          });
          const result = await uploadFileInternal(prepared.filePath, {
            ...options,
            file: entry.file,
            fileName: entry.fileName || options.fileName,
            contentSecuritySessionId,
            clientImageCompressed: prepared.compressed,
            silentError: true
          }, true, imageSecurityPolicy);
          if (isItemCancelled(entry.index)) {
            outcomes[entry.index] = { Code: 0, Error: contentSecurityError('Cancelled') };
            continue;
          }
          const data = result.Data || {};
          const returnedSecurityStatus = String(data.ContentSecurityStatus || '');
          if (data.ContentSecurityReviewId && returnedSecurityStatus === 'Rejected') {
            const rejectedError = contentSecurityError('Rejected');
            outcomes[entry.index] = { Code: 0, Error: rejectedError, Result: result };
            notifyUploadItem(options, { Index: entry.index, Status: 'rejected', Error: rejectedError, Result: result });
          } else if (data.ContentSecurityReviewId && returnedSecurityStatus === 'Error') {
            const reviewError = contentSecurityError('Error');
            outcomes[entry.index] = { Code: 0, Error: reviewError, Result: result };
            notifyUploadItem(options, { Index: entry.index, Status: 'error', Error: reviewError, Result: result });
          } else if (data.ContentSecurityReviewId && returnedSecurityStatus === 'Pending') {
            const reviewId = String(data.ContentSecurityReviewId);
            if (options.deferContentSecurityReview === true) {
              outcomes[entry.index] = { Code: 1, Data: data, Result: result, PendingReview: true };
              notifyUploadItem(options, { Index: entry.index, Status: 'checking', Result: result });
            } else {
              pending.push({ entry, result, reviewId });
              reviewIndexes[reviewId] = entry.index;
              notifyUploadItem(options, { Index: entry.index, Status: 'checking', Result: result });
            }
          } else {
            outcomes[entry.index] = { Code: 1, Data: data, Result: result };
            notifyUploadItem(options, { Index: entry.index, Status: 'passed', Result: result });
          }
        } catch (error) {
          const normalized = error || { Code: 0, Msg: '上传失败' };
          outcomes[entry.index] = { Code: 0, Error: normalized };
          notifyUploadItem(options, {
            Index: entry.index,
            Status: normalized.Cancelled ? 'cancelled' : 'error',
            Error: normalized
          });
        }
      }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, entries.length) }, () => worker()));

    const activePending = pending.filter((item) => !isItemCancelled(item.entry.index));
    for (const item of pending) {
      if (activePending.indexOf(item) >= 0) continue;
      outcomes[item.entry.index] = { Code: 0, Error: contentSecurityError('Cancelled') };
    }
    if (activePending.length) {
      try {
        const reviewed = await waitForContentSecurityBatch(
          activePending.map((item) => item.reviewId),
          {
            ...options,
            isReviewCancelled: (reviewId) => isItemCancelled(reviewIndexes[reviewId])
          }
        );
        const statuses = {};
        reviewed.Items.forEach((item) => { statuses[item.ReviewId] = item.Status; });
        activePending.forEach((item) => {
          const status = statuses[item.reviewId] || 'Error';
          if (status === 'Passed' && !isItemCancelled(item.entry.index)) {
            item.result.Data.ContentSecurityStatus = 'Passed';
            outcomes[item.entry.index] = { Code: 1, Data: item.result.Data, Result: item.result };
            notifyUploadItem(options, { Index: item.entry.index, Status: 'passed', Result: item.result });
            return;
          }
          const error = contentSecurityError(status);
          outcomes[item.entry.index] = { Code: 0, Error: error };
          notifyUploadItem(options, {
            Index: item.entry.index,
            Status: String(status || 'error').toLowerCase(),
            Error: error
          });
        });
      } catch (error) {
        activePending.forEach((item) => {
          const normalized = error || contentSecurityError('Error');
          outcomes[item.entry.index] = { Code: 0, Error: normalized };
          notifyUploadItem(options, {
            Index: item.entry.index,
            Status: normalized.Cancelled ? 'cancelled' : 'error',
            Error: normalized
          });
        });
      }
    }

    return outcomes;
  }

  function apiEngineRun(key, data = {}, options = {}) {
    const body = { ...(data || {}) };
    if (config.osClient && body.OsClient === undefined) body.OsClient = config.osClient;
    return post(`/apiengine/${key}`, body, { apiEngine: true, checkCode: options.checkCode !== false, ...options });
  }

  function apiEngineRunLegacy(key, data = {}, options = {}) {
    const body = { ApiEngineKey: key, OsClient: config.osClient, ...(data || {}) };
    return post('/api/ApiEngine/Run', body, { checkCode: false, ...options });
  }

  function formEngineRequest(action, table, data = {}, options = {}) {
    const actionKey = String(action || '').toLowerCase();
    const readActions = ['gettabledata', 'getformdata', 'gettabledatatree'];
    const isRead = readActions.indexOf(actionKey) >= 0;
    const payload = ['uptformdata', 'uptformdatabywhere', 'uptformdatabatch', 'upttabledata'].includes(actionKey) ? projectFormUpdatePayload(data) : data;
    const body = { OsClient: config.osClient, FormEngineKey: table, ...(payload || {}) };

    if (isRead && config.formQueryEngineKey && options.readUseQueryEngine !== false) {
      return apiEngineRun(config.formQueryEngineKey, { Action: actionKey, ...body }, { checkCode: false, ...options });
    }

    return post(`/api/formengine/${actionKey}-${table}`, body, { checkCode: false, ...options });
  }

  function formEngineAnonymous(action, table, data = {}, options = {}) {
    const name = String(action || '');
    const body = { FormEngineKey: table, OsClient: config.osClient, ...(data || {}) };
    return post(`/api/FormEngine/${name}`, body, { auth: false, checkCode: false, ...options });
  }

  function formEngineMetadata(action, first, second = {}, options = {}) {
    const body = typeof first === 'string'
      ? { Name: first, ...(second || {}) }
      : { ...(first || {}) };
    if (config.osClient && body.OsClient === undefined) body.OsClient = config.osClient;
    return post(`/api/FormEngine/${action}`, body, { checkCode: false, ...options });
  }

  function withCallback(promise, callback) {
    if (typeof callback === 'function') {
      promise.then((result) => callback(result)).catch((error) => callback(error));
    }
    return promise;
  }

  // 兼容旧版 FormEngine 调用：既支持 (table, row, callback)，也支持完整参数对象。
  function normalizeLegacyFormArgs(first, second, third, rowModelMode = false) {
    let data = {};
    let callback = third;
    if (typeof first === 'string') {
      const source = second && typeof second === 'object' ? second : {};
      data.FormEngineKey = first;
      if (rowModelMode) {
        data._RowModel = {};
        Object.keys(source).forEach((key) => {
          if (key === 'Id') {
            // 新增接口的外层 Id 用于请求寻址，行模型中的 Id 才会进入表单 V8 上下文。
            data.Id = source[key];
            data._RowModel.Id = source[key];
          } else data._RowModel[key] = source[key];
        });
      } else {
        data = { ...data, ...source };
      }
      if (typeof second === 'function') callback = second;
    } else {
      data = first && typeof first === 'object' ? { ...first } : {};
      callback = typeof second === 'function' ? second : third;
    }
    if (config.osClient && data.OsClient === undefined) data.OsClient = config.osClient;
    return { data, callback };
  }

  // 只过滤表单引擎保留的日志参数，保留业务对象、权限上下文和版本备注。
  function projectFormUpdatePayload(data) {
    if (Array.isArray(data)) return data.map(projectFormUpdatePayload);
    if (!data || typeof data !== 'object') return data;
    let result = data;
    for (const key of Object.keys(data)) {
      const name = key.toLowerCase();
      if (name === '_datalog') {
        if (result === data) result = { ...data };
        delete result[key];
      } else if (name === '_activitydata' && data[key] && typeof data[key] === 'object') {
        const activity = data[key];
        if (!Object.keys(activity).some(kind => kind.toLowerCase() === 'datalog')) continue;
        if (result === data) result = { ...data };
        result[key] = Object.fromEntries(Object.entries(activity).filter(([kind]) => kind.toLowerCase() !== 'datalog'));
        if (!Object.keys(result[key]).length) delete result[key];
      } else if (name === '_formdata' || name === '_rowmodel') {
        const row = projectFormUpdatePayload(data[key]);
        if (row === data[key]) continue;
        if (result === data) result = { ...data };
        result[key] = row;
      }
    }
    return result;
  }

  const formWriteOuterKeys = new Set([
    'FormEngineKey', 'OsClient', 'Id', '_SysMenuId', '_TableChildAuth',
    '_InvokeType', '_NotSaveField', '_NoLineForAdd', '_ForceUpt', '_ActivityData', '_Lang'
  ]);

  function normalizeFormWriteOptions(options = {}) {
    return {
      ...options,
      Header: options.Header || options.Headers || options.header || options.headers || {},
      Auth: options.Auth !== undefined ? options.Auth : options.auth,
      Timeout: options.Timeout || options.timeout,
      SilentError: options.SilentError === true || options.silentError === true
    };
  }

  function formEngineUpdate(first, second, third) {
    if (typeof first !== 'string') {
      const { data, callback } = normalizeLegacyFormArgs(first, second, third);
      return withCallback(legacyPost(legacyApi.UptFormData, projectFormUpdatePayload(data)), callback);
    }

    const source = second && typeof second === 'object' ? projectFormUpdatePayload(second) : {};
    const callback = typeof third === 'function' ? third : null;
    const options = normalizeFormWriteOptions(third && typeof third === 'object' ? third : {});
    const rowId = source.Id;
    const outer = { FormEngineKey: first, Id: rowId };
    const patch = {};

    Object.keys(source).forEach((key) => {
      if (key === '_FormData' || key === '_RowModel') return;
      if (formWriteOuterKeys.has(key)) outer[key] = source[key];
      else patch[key] = source[key];
    });
    Object.assign(patch, source._RowModel || {}, source._FormData || {});
    if (config.osClient && outer.OsClient === undefined) outer.OsClient = config.osClient;

    const promise = (async () => {
      if (rowId === undefined || rowId === null || rowId === '') {
        return { Code: 0, Msg: 'UptFormData requires Id.' };
      }
      const readParam = {
        FormEngineKey: first,
        Id: rowId,
        ...(outer._SysMenuId ? { _SysMenuId: outer._SysMenuId } : {}),
        ...(outer._TableChildAuth ? { _TableChildAuth: outer._TableChildAuth } : {})
      };
      const current = await legacyPost(legacyApi.GetFormData, readParam, null, options);
      if (!current || Number(current.Code) !== 1 || !current.Data) return current;
      const formData = { ...current.Data, ...patch, Id: rowId };
      return legacyPost(legacyApi.UptFormData, { ...outer, _FormData: formData }, null, options);
    })();
    return withCallback(promise, callback);
  }

  async function legacyPost(url, data = {}, callback, option = {}) {
    const body = await request({
      url,
      data: data || {},
      method: option.Method || 'POST',
      headers: option.Header || option.Headers || {},
      apiEngine: !!option.IsApiEngine,
      auth: option.Auth !== false,
      timeout: option.Timeout,
      checkCode: false,
      silentError: option.SilentError === true
    });
    const result = body && typeof body === 'object' ? { ...body, Headers: body.Headers || {} } : body;
    if (typeof callback === 'function') callback(result, result && result.Headers);
    return result;
  }

  async function legacyGet(url, data = {}, callback, option = {}) {
    const body = await request({
      url,
      data: data || {},
      method: 'GET',
      headers: option.Header || option.Headers || {},
      apiEngine: !!option.IsApiEngine,
      auth: option.Auth !== false,
      timeout: option.Timeout,
      responseType: option.ResponseType,
      checkCode: false,
      silentError: option.SilentError === true
    });
    const result = option.ResponseType === 'arraybuffer'
      ? { Code: 1, Data: body, Headers: {} }
      : (body && typeof body === 'object' ? { ...body, Headers: body.Headers || {} } : body);
    if (typeof callback === 'function') callback(result, result && result.Headers);
    return result;
  }

  async function legacyRawRequest(param = {}) {
    const method = param.Method || param.method || 'POST';
    const url = param.Url || param.url || param.path || '';
    const data = param.Data || param.Param || param.data || {};
    const body = await request({
      url,
      data,
      method,
      headers: param.Header || param.Headers || param.headers || {},
      apiEngine: !!param.IsApiEngine,
      auth: param.Auth !== false,
      timeout: param.Timeout,
      responseType: param.ResponseType,
      checkCode: false,
      silentError: param.SilentError === true
    });
    return { data: body, headers: body && body.Headers ? body.Headers : {} };
  }

  function legacyOpen(url) {
    const runtimeUni = getUni();
    if (runtimeUni && typeof runtimeUni.navigateTo === 'function') {
      runtimeUni.navigateTo({ url });
      return;
    }
    if (hasWindow()) window.location.href = url;
  }

  function legacyNavigateTo(url, isVerify) {
    if (isVerify && !legacyIsLogin()) {
      if (config.loginUrl) legacyOpen(config.loginUrl);
      else toast('请登录');
      return;
    }
    legacyOpen(url);
  }

  function legacyGetCurrentUser(refresh, callback) {
    if (refresh) {
      legacyPost('/apiengine/platform-current-user', {}, (result) => {
        if (result && result.Code) legacySetCurrentUser(result.Data || {});
        if (typeof callback === 'function') callback(result);
      }, { IsApiEngine: true });
    }
    return getUser() || deserializeUser(storage.get('CurrentUser')) || {};
  }

  function legacySetCurrentUser(user) {
    setUser(user || {});
    storage.set('CurrentUser', serializeUser(user || {}));
  }

  function legacyGetToken() {
    return getToken() || storage.get('Token') || storage.get('authorization') || '';
  }

  function legacySetToken(token) {
    setToken(token || '');
    storage.set('Token', token || '');
    storage.set('authorization', token || '');
    storage.set('TokenExpires', token ? formatDate(addTime(new Date(), 'm', 15), 'yyyy-MM-dd HH:mm:ss') : '');
    if (!token) legacySetCurrentUser({});
  }

  function legacyIsLogin() {
    const user = legacyGetCurrentUser();
    return !!(legacyGetToken() && user && user.Id);
  }

  function legacyGetUrlQuery(property, pageInstance) {
    let query = null;
    if (pageInstance) {
      query = (pageInstance.$mp && pageInstance.$mp.query) ||
        (pageInstance.$scope && pageInstance.$scope.options) ||
        (pageInstance.$page && pageInstance.$page.options) ||
        (pageInstance.$options && pageInstance.$options.pageQuery) ||
        null;
    }
    if (!query && hasWindow()) {
      query = {};
      const params = new URLSearchParams(window.location.search || '');
      params.forEach((value, key) => { query[key] = value; });
    }
    return property ? (query && query[property]) : query;
  }

  function legacyGetStrLength(value) {
    const text = String(value || '');
    const chinese = text.match(/[\u4e00-\u9fa5\u3000-\u303f\uff00-\uffef]/g);
    return (chinese ? chinese.length * 2 : 0) + text.length - (chinese ? chinese.length : 0);
  }

  function legacyTips(text, isSuccess = true, timeOrOption = {}) {
    const option = typeof timeOrOption === 'object' ? timeOrOption : { Time: timeOrOption };
    const runtimeUni = getUni();
    if (runtimeUni && typeof runtimeUni.showToast === 'function') {
      runtimeUni.showToast({
        title: String(text || ''),
        icon: option.Icon || (isSuccess === false ? 'none' : 'success'),
        duration: option.Time || (isSuccess === false ? 2000 : 1000)
      });
      return;
    }
    toast(text);
  }

  function legacyConfirmTips(content, callback, option = {}) {
    const runtimeUni = getUni();
    if (runtimeUni && typeof runtimeUni.showModal === 'function') {
      runtimeUni.showModal({
        title: option.Title || '提示',
        content: String(content || ''),
        showCancel: option.ShowCancel === false ? false : true,
        confirmColor: option.OKColor || '#5677fc',
        confirmText: option.OKText || '确定',
        success(res) {
          if (res.confirm && typeof callback === 'function') callback(res);
          if (!res.confirm && typeof option.CancelCallback === 'function') option.CancelCallback(res);
        }
      });
      return;
    }
    confirm(content).then((ok) => {
      if (ok && typeof callback === 'function') callback();
      if (!ok && typeof option.CancelCallback === 'function') option.CancelCallback();
    });
  }

  function legacyLoading(title, mask = true) {
    const runtimeUni = getUni();
    if (runtimeUni && typeof runtimeUni.showLoading === 'function') {
      runtimeUni.showLoading({ title: title || '请稍候...', mask });
    }
  }

  function legacyHideLoading() {
    const runtimeUni = getUni();
    if (runtimeUni && typeof runtimeUni.hideLoading === 'function') runtimeUni.hideLoading();
  }

  async function legacyUpload(param = {}, callback) {
    if (!param.File && !param.file && !param.filePath) {
      const error = { Code: 0, Msg: '前端参数错误！' };
      if (typeof callback === 'function') callback(error);
      return error;
    }
    try {
      legacyLoading('上传中...');
      const result = await uploadFile(param.File || param.filePath || param.file, {
        file: param.FileObject || param.fileObject || param.file,
        fileName: param.FileName || param.fileName,
        path: param.Path || param.path || 'upload',
        limit: param.Limit,
        preview: param.Preview,
        anonymous: !!param._Anonymous,
        name: param.Name || param.name || 'file',
        formData: param
      });
      if (typeof callback === 'function') callback(result);
      return result;
    } catch (error) {
      const result = error && error.Code !== undefined ? error : { Code: 0, Data: error, Msg: error && error.message ? error.message : '上传失败' };
      if (typeof callback === 'function') callback(result);
      return result;
    } finally {
      legacyHideLoading();
    }
  }

  function base64ToBlob(dataURI) {
    const byteString = atob(String(dataURI).split(',')[1] || '');
    const mimeString = String(dataURI).split(',')[0].split(':')[1].split(';')[0];
    const buffer = new ArrayBuffer(byteString.length);
    const view = new Uint8Array(buffer);
    for (let i = 0; i < byteString.length; i += 1) view[i] = byteString.charCodeAt(i);
    return new Blob([buffer], { type: mimeString });
  }

  function base64ToFile(dataurl, filename = 'file') {
    const blob = base64ToBlob(dataurl);
    if (typeof File !== 'undefined') return new File([blob], filename, { type: blob.type });
    blob.name = filename;
    return blob;
  }

  function legacyDownload(url, option = {}, callback) {
    const runtimeUni = getUni();
    if (runtimeUni && typeof runtimeUni.downloadFile === 'function') {
      legacyLoading('下载中...');
      return new Promise((resolve) => {
        runtimeUni.downloadFile({
          url,
          ...(option || {}),
          success(res) {
            const result = { Code: res.statusCode === 200 ? 1 : 0, Data: res, Msg: res.errMsg || '' };
            if (typeof callback === 'function') callback(result);
            resolve(result);
          },
          fail(err) {
            const result = { Code: 0, Data: err, Msg: err.errMsg || '下载失败' };
            if (typeof callback === 'function') callback(result);
            resolve(result);
          },
          complete() {
            legacyHideLoading();
          }
        });
      });
    }
    return legacyGet(url, {}, callback, option);
  }

  function install(app, options = {}) {
    if (Object.keys(options).length) configure(options);
    if (!app || !app.config) return client;
    app.config.globalProperties.$V8 = client;
    app.config.globalProperties.$Microi = client;
    app.config.globalProperties.V8 = client;
    if (typeof app.provide === 'function') app.provide('MicroiV8', client);
    return client;
  }

  // 现代接口：新项目优先使用这些小写方法和命名空间。
  const client = {
    get config() {
      return config;
    },
    storage,
    configure,
    install,
    request,
    get,
    post,
    toast,
    confirm,
    getToken,
    setToken,
    clearToken,
    removeToken: clearToken,
    getDid,
    readTokenClaims,
    shouldRefreshToken,
    refreshToken,
    resumeAuthSession,
    startTokenMaintenance,
    stopTokenMaintenance,
    getUser,
    setUser,
    setCurrentUser: setUser,
    getCurrentUser: getUser,
    assetUrl,
    resolvePublicResource,
    reportPublicResourceFailure,
    sanitizeAssetUrl: assetUrl,
    resolveAssetUrl: assetUrl,
    resolveAvatarUrl: resolveFileUrl,
    resolveFileUrl,
    isBlockedAsset,
    extractUploadPath,
    normalizeUploadValue,
    normalizeUploadEntries,
    uploadFile,
    uploadFiles,
    waitForContentSecurity,
    waitForContentSecurityBatch,
    getContentSecurityStatuses,
    getSafeArea,
    formatDate,
    toNumber,
    maskPhone,
    formatCompactNumber,
    ApiEngine: {
      Run: apiEngineRun,
      RunLegacy: apiEngineRunLegacy
    },
    FormEngine: {
      Request: formEngineRequest,
      GetDiyTableModel: (table, data, options) => formEngineMetadata('GetDiyTableModel', table, data, options),
      GetDiyFieldList: (data, options) => formEngineMetadata('GetDiyFieldList', data, {}, options),
      GetDiyFieldByDiyTables: (data, options) => formEngineMetadata('GetDiyFieldByDiyTables', data, {}, options),
      GetTableData: (table, data, options) => formEngineRequest('gettabledata', table, data, options),
      GetFormData: (table, data, options) => formEngineRequest('getformdata', table, data, options),
      GetTableDataTree: (table, data, options) => formEngineRequest('gettabledatatree', table, data, options),
      AddFormData: (table, data, options) => formEngineRequest('addformdata', table, data, options),
      UptFormData: (table, data, options) => formEngineRequest('uptformdata', table, data, options),
      DelFormData: (table, data, options) => formEngineRequest('delformdata', table, data, options),
      GetTableDataAnonymous: (table, data, options) => formEngineAnonymous('GetTableDataAnonymous', table, data, options),
      GetFormDataAnonymous: (table, data, options) => formEngineAnonymous('GetFormDataAnonymous', table, data, options),
      GetTableDataTreeAnonymous: (table, data, options) => formEngineAnonymous('GetTableDataTreeAnonymous', table, data, options)
    }
  };

  // 旧版前端 V8 依赖的后端接口路径，保留原名称以减少迁移成本。
  const legacyApi = {
    MicroiInit: '/apiengine/microi-init',
    GetSysConfig: '/apiengine/platform-sys-config',
    GetSysConfigFallback: '/api/FormEngine/GetSysConfig',
    Login: '/api/SysUser/login',
    AddFormData: '/api/FormEngine/addFormData',
    AddFormDataBatch: '/api/FormEngine/addFormDataBatch',
    DelFormData: '/api/FormEngine/delFormData',
    DelFormDataBatch: '/api/FormEngine/delFormDataBatch',
    DelFormDataByWhere: '/api/FormEngine/delFormDataByWhere',
    UptFormData: '/api/FormEngine/uptFormData',
    UptFormDataBatch: '/api/FormEngine/uptFormDataBatch',
    UptFormDataByWhere: '/api/FormEngine/uptFormDataByWhere',
    GetFormData: '/api/FormEngine/getFormData',
    GetFormDataAnonymous: '/api/FormEngine/getFormDataAnonymous',
    GetTableData: '/api/FormEngine/getTableData',
    GetTableDataAnonymous: '/api/FormEngine/GetTableDataAnonymous',
    GetTableDataTree: '/api/FormEngine/getTableDataTree',
    GetTableDataTreeAnonymous: '/api/FormEngine/getTableDataTreeAnonymous',
    ApiEngineRun: '/api/ApiEngine/run',
    ModuleEngineRun: '/apiengine/platform-module-data',
    RefreshToken: '/api/SysUser/refreshToken',
    RefreshLoginUser: '/apiengine/platform-sys-user-admin?Action=RefreshLoginUser',
    Upload: '/api/HDFS/Upload',
    UploadAnonymous: '/api/HDFS/uploadAnonymous',
    UniappUpload: '/api/HDFS/UniappUpload',
    UniappUploadAnonymous: '/api/HDFS/uniappUploadAnonymous',
    GetCurrentUser: '/apiengine/platform-current-user',
    GetDateTimeNow: '/api/os/getDateTimeNow',
    AddSysLog: '/apiengine/platform-client-log',
    GetOsClientByDomain: '/apiengine/platform-os-client-by-domain',
    ApiEngine: {}
  };

  // 旧版接口：尽量保持历史项目里的调用名、字段名和回调形态。
  Object.assign(client, {
    Store: null,
    IDE: getUni() ? 'UniApp' : 'PCVue3',
    AppLogo: '',
    AppKey: '',
    H5Url: config.webBase || '',
    DateTimeNow: new Date(),
    ClientType: getUni() ? 'H5' : 'Web',
    ClientSystem: '',
    PageUrlLogin: config.loginUrl || '',
    PageSizes: [10, 20, 50, 100],
    SysConfig: {},
    SafeArea: getSafeArea(),
    Api: legacyApi,
    Extend: {
      Open: legacyOpen,
      DateTimeFormat: formatDate,
      DateDiff: diffTime,
      Add0(value, length) {
        return String(value || '').padStart(Number(length || 0), '0');
      }
    },
    Window: {},
    Form: {},
    IsNull(value) {
      return value === null || value === undefined || value === '' || value === 'undefined' || value === 'null';
    },
    IsNotNull(value) {
      return !client.IsNull(value);
    },
    FormSet(fieldName, value) {
      client.Form[fieldName] = value;
    },
    Run(v8Code) {
      return Function('V8', `"use strict"; return (async function(){${v8Code || ''}\n}).call(V8);`)(client);
    },
    Open: legacyOpen,
    GetFileServerUrl: assetUrl,
    GetStorageSync: storage.get,
    SetStorageSync: storage.set,
    GetOsClientByDomain: async function getOsClientByDomain(getCache) {
      const cached = getCache ? storage.get('OsClient') : '';
      if (cached) {
        configure({ osClient: cached });
        return { Code: 1, Data: { OsClient: cached } };
      }
      const domain = hasWindow() ? window.location.host.toLowerCase() : '';
      const result = await legacyPost(legacyApi.GetOsClientByDomain, { Domain: domain }, null, {
        Auth: false,
        IsApiEngine: true,
        SilentError: true
      });
      if (result && result.Code === 1 && result.Data && result.Data.OsClient) {
        configure({ osClient: result.Data.OsClient });
        storage.set('OsClient', result.Data.OsClient);
      }
      return result;
    },
    GetSysConfig: async function getSysConfig(refresh) {
      if (!refresh) {
        const cached = storage.get('SysConfig');
        if (cached) return parseMaybeJson(cached, {});
      }
      const sysConfigParam = {
        OsClient: config.osClient,
        _SearchEqual: { IsEnable: 1 }
      };
      let result;
      try {
        result = await legacyPost(legacyApi.GetSysConfig, sysConfigParam, null, {
          Auth: false,
          IsApiEngine: true,
          SilentError: true
        });
      } catch (error) {
        if (!shouldFallbackPlatformSysConfig(error)) throw error;
        result = await legacyPost(legacyApi.GetSysConfigFallback, sysConfigParam, null, {
          Auth: false,
          SilentError: true
        });
      }
      if (shouldFallbackPlatformSysConfig(result)) {
        result = await legacyPost(legacyApi.GetSysConfigFallback, sysConfigParam, null, {
          Auth: false,
          SilentError: true
        });
      }
      if (result && result.Code === 1) {
        const model = result.Data || {};
        client.SysConfig = model;
        if (model.FileServer) configure({ fileServer: model.FileServer });
        if (model.H5Url) client.H5Url = model.H5Url;
        if (model.AppLogo) client.AppLogo = model.AppLogo;
        storage.set('SysConfig', JSON.stringify(model));
        return model;
      }
      return null;
    },
    GetSysConfigSync() {
      return client.SysConfig && Object.keys(client.SysConfig).length
        ? client.SysConfig
        : parseMaybeJson(storage.get('SysConfig'), {});
    },
    SetSysConfig(sysConfig) {
      const model = typeof sysConfig === 'string' ? parseMaybeJson(sysConfig, {}) : (sysConfig || {});
      client.SysConfig = model;
      storage.set('SysConfig', JSON.stringify(model));
    },
    InitDateTimeTimer: null,
    InitDateTimeNow() {
      return legacyPost(legacyApi.GetDateTimeNow, {}, (result) => {
        if (result && result.Code) {
          client.DateTimeNow = new Date(result.Data);
          if (client.InitDateTimeTimer) clearInterval(client.InitDateTimeTimer);
          client.InitDateTimeTimer = setInterval(() => {
            client.DateTimeNow = addTime(client.DateTimeNow, 's', 1);
          }, 1000);
        }
      });
    },
    RefreshLoginUser: async function refreshLoginUser() {
      const result = await legacyPost(legacyApi.RefreshLoginUser, {}, null, { IsApiEngine: true });
      if (result && result.Code) legacySetCurrentUser(result.Data || {});
      return result;
    },
    RefreshToken: async function refreshToken(callback) {
      const token = legacyGetToken();
      if (!token) return { Code: 0, Msg: 'Token 为空。' };
      const result = await client.refreshToken();
      if (result && result.Code) legacySetCurrentUser(result.Data || {});
      if (typeof callback === 'function') callback(result);
      return result;
    },
    ArrayBufferToBase64(arrayBuffer) {
      const bytes = new Uint8Array(arrayBuffer);
      let binary = '';
      bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
      if (typeof btoa === 'function') return btoa(binary);
      return binary;
    },
    GetCurrentUser: legacyGetCurrentUser,
    SetCurrentUser: legacySetCurrentUser,
    GetToken: legacyGetToken,
    SetToken: legacySetToken,
    Login(param) {
      const loginParam = { ...(param || {}) };
      if (!loginParam._ClientType) loginParam._ClientType = config.clientType || (getUni() ? 'Mobile' : 'PC');
      return legacyPost(legacyApi.Login, loginParam, (result) => {
        if (result && result.Code) legacySetCurrentUser(result.Data || {});
      }, { DataType: 'form' });
    },
    Logout() {
      legacySetToken('');
    },
    Tips: legacyTips,
    Msg: legacyTips,
    GetStrLength: legacyGetStrLength,
    ConfirmTips: legacyConfirmTips,
    IsAndroid() {
      return String(getSafeArea().platform || '').toLowerCase() === 'android';
    },
    IsPhoneX() {
      const area = getSafeArea();
      return area.bottom > 0;
    },
    Loading: legacyLoading,
    ShowLoading: legacyLoading,
    HideLoading: legacyHideLoading,
    Post: legacyPost,
    PostAsync: legacyPost,
    Get: legacyGet,
    PostAll(allParams = [], callback) {
      return withCallback(Promise.all(allParams.map((item) => legacyPost(item.Url || item.url, item.Data || item.Param || item.data || {}, null, item))), callback);
    },
    request(options = {}) {
      if (options && (options.Url || options.Data || options.Method || options.Param)) return legacyRawRequest(options);
      return request(options);
    },
    GetClientType() {
      return getUni() ? 'H5' : 'Web';
    },
    GetClientSystem() {
      return getSafeArea().platform || '';
    },
    AddSysLog(param) {
      return legacyPost(legacyApi.AddSysLog, param || {}, null, { DataType: 'form', SilentError: true });
    },
    CheckResult(result) {
      if (!result || typeof result !== 'object') return false;
      if (result.Code !== 1) {
        legacyTips(result.Msg || '操作失败', false, 3000);
        return false;
      }
      return true;
    },
    IsLogin: legacyIsLogin,
    NavigateTo: legacyNavigateTo,
    RouterPush: legacyNavigateTo,
    Upload: legacyUpload,
    UploadAnonymous(param, callback) {
      return legacyUpload({ ...(param || {}), _Anonymous: true }, callback);
    },
    Download: legacyDownload,
    DownloadFile: legacyDownload,
    ImgBase64ToFile: base64ToFile,
    ImgBase63ToBlob: base64ToBlob,
    HidePhone: maskPhone,
    ImgExtensions: ['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp', '.svg'],
    IsImg(link = '') {
      const clean = String(link || '').split('?')[0].toLowerCase();
      return client.ImgExtensions.some((ext) => clean.endsWith(ext));
    },
    NavigateToMiniProgram(appId, path, param, callback) {
      const runtimeUni = getUni();
      if (runtimeUni && typeof runtimeUni.navigateToMiniProgram === 'function') {
        runtimeUni.navigateToMiniProgram({
          appId,
          path,
          extraData: param,
          success: (res) => callback && callback({ Code: 1, Data: res }),
          fail: (err) => callback && callback({ Code: 0, Data: err, Msg: err.errMsg })
        });
      }
    },
    GetUrlQuery: legacyGetUrlQuery,
    GetCountStr(count) {
      return formatCompactNumber(count, Number(count) < 100000 ? 2 : 1);
    }
  });

  // 这些属性在旧项目中常被直接赋值，因此保留取值器和赋值器同步到 config。
  Object.defineProperties(client, {
    ApiBase: {
      get: () => config.apiBase,
      set: (value) => configure({ apiBase: value })
    },
    OsClient: {
      get: () => config.osClient,
      set: (value) => configure({ osClient: value })
    },
    FileServer: {
      get: () => config.fileServer,
      set: (value) => configure({ fileServer: value })
    }
  });

  // 新旧两套接口引擎调用方式并存：字符串 key 走新路由，对象参数兼容旧路由。
  Object.assign(client.ApiEngine, {
    Run(urlOrKey, dataOrCallback, callbackOrOptions, optionsOrCallback) {
      // 兼容原回调重载，同时把独立请求选项传到底层；不能把超时选项当作回调后丢弃。
      const optionArgs = typeof urlOrKey === 'string'
        ? [callbackOrOptions, optionsOrCallback]
        : [dataOrCallback, callbackOrOptions, optionsOrCallback];
      const options = Object.assign({ checkCode: false }, ...optionArgs.filter(
        value => value && typeof value === 'object' && !Array.isArray(value)));
      const cb = [dataOrCallback, callbackOrOptions, optionsOrCallback].find(value => typeof value === 'function');
      if (typeof urlOrKey === 'string') {
        const data = dataOrCallback && typeof dataOrCallback === 'object' ? dataOrCallback : {};
        return withCallback(apiEngineRun(urlOrKey, data, options), cb);
      }
      const param = urlOrKey || {};
      const key = param.ApiEngineKey || param.apiEngineKey;
      return withCallback(key ? apiEngineRun(key, param, options) : apiEngineRunLegacy('', param, options), cb);
    },
    RunDirect: apiEngineRun,
    RunLegacy: apiEngineRunLegacy
  });

  // 模块引擎和表单引擎沿用旧版命名，内部统一走 legacyPost。
  client.ModuleEngine = {
    Run(moduleKeyOrParam, dataOrCallback, callback) {
      const data = typeof moduleKeyOrParam === 'string'
        ? { ModuleEngineKey: moduleKeyOrParam, ...(dataOrCallback || {}) }
        : (moduleKeyOrParam || {});
      const cb = typeof dataOrCallback === 'function' ? dataOrCallback : callback;
      return withCallback(legacyPost(legacyApi.ModuleEngineRun, { Action: 'GetTableData', ...data }), cb);
    }
  };

  Object.assign(client.FormEngine, {
    AddFormData(first, second, third) {
      const { data, callback } = normalizeLegacyFormArgs(first, second, third, true);
      return withCallback(legacyPost(legacyApi.AddFormData, data), callback);
    },
    AddFormDataBatch(param, callback) {
      return withCallback(legacyPost(legacyApi.AddFormDataBatch, param || {}), callback);
    },
    AddTableData(param, callback) {
      return withCallback(legacyPost(legacyApi.AddFormDataBatch, param || {}), callback);
    },
    DelFormData(param, callback) {
      return withCallback(legacyPost(legacyApi.DelFormData, param || {}), callback);
    },
    DelFormDataBatch(param, callback) {
      return withCallback(legacyPost(legacyApi.DelFormDataBatch, param || {}), callback);
    },
    DelFormDataByWhere(param, callback) {
      return withCallback(legacyPost(legacyApi.DelFormDataByWhere, param || {}), callback);
    },
    UptFormData(first, second, third) {
      return formEngineUpdate(first, second, third);
    },
    UptFormDataByWhere(param, callback) {
      return withCallback(legacyPost(legacyApi.UptFormDataByWhere, projectFormUpdatePayload(param || {})), callback);
    },
    UptFormDataBatch(param, callback) {
      return withCallback(legacyPost(legacyApi.UptFormDataBatch, projectFormUpdatePayload(param || {})), callback);
    },
    UptTableData(param, callback) {
      return withCallback(legacyPost(legacyApi.UptFormDataBatch, projectFormUpdatePayload(param || {})), callback);
    },
    GetFormData(first, second, third) {
      const { data, callback } = normalizeLegacyFormArgs(first, second, third);
      return withCallback(legacyPost(`${legacyApi.GetFormData}-${data.FormEngineKey || ''}`, data), callback);
    },
    GetFormDataAnonymous(first, second, third) {
      const { data, callback } = normalizeLegacyFormArgs(first, second, third);
      return withCallback(legacyPost(legacyApi.GetFormDataAnonymous, data, null, { Auth: false }), callback);
    },
    GetTableData(first, second, third) {
      const { data, callback } = normalizeLegacyFormArgs(first, second, third);
      return withCallback(legacyPost(legacyApi.GetTableData, data), callback);
    },
    GetTableDataAnonymous(first, second, third) {
      const { data, callback } = normalizeLegacyFormArgs(first, second, third);
      return withCallback(legacyPost(legacyApi.GetTableDataAnonymous, data, null, { Auth: false }), callback);
    },
    GetTableDataTree(first, second, third) {
      const { data, callback } = normalizeLegacyFormArgs(first, second, third);
      return withCallback(legacyPost(legacyApi.GetTableDataTree, data), callback);
    },
    GetTableDataTreeAnonymous(first, second, third) {
      const { data, callback } = normalizeLegacyFormArgs(first, second, third);
      return withCallback(legacyPost(legacyApi.GetTableDataTreeAnonymous, data, null, { Auth: false }), callback);
    }
  });

  installDatePrototypeCompat();
  return client;
}

export const V8 = createMicroiV8();
export const MicroiV8 = V8;
export const installMicroiV8 = (app, options = {}) => V8.install(app, options);

export default V8;
