import { readPlatformDatabaseFailure } from "./platform-bootstrap-diagnostics.js";
import { readApiServiceBusy } from "./api-error-message.js";

const PLATFORM_SYS_CONFIG_URL = "/apiengine/platform-sys-config";
const LEGACY_SYS_CONFIG_URL = "/api/FormEngine/GetSysConfig";
const FALLBACK_HTTP_STATUSES = new Set([404, 405, 501]);
// 首次加载远程租户配置实测可超过15秒；仍以一分钟上限确保故障能够进入可重试的错误界面。
export const PLATFORM_BOOTSTRAP_REQUEST_TIMEOUT_MS = 60000;
const RETRYABLE_DATABASE_READS = new Set([
    "DatabaseEndpointUnreachable", "DatabasePoolExhausted", "DatabaseCapacityExceeded"
]);

function responsePayload(value) {
    if (!value) return null;
    if (value.response && value.response.data !== undefined) return value.response.data;
    return value;
}

export function shouldFallbackPlatformSysConfig(value) {
    const status = Number(
        value?.response?.status ?? value?.status ?? value?.statusCode ?? 0
    );
    if (FALLBACK_HTTP_STATUSES.has(status)) return true;

    const payload = responsePayload(value);
    if (!payload || Number(payload.Code) === 1) return false;
    const message = String(payload.Msg || payload.Message || "").toLowerCase();
    if (!message) return false;

    // Dynamic ApiEngine routing historically returned HTTP 200 + DosResult.Code=0
    // for a missing engine.  Only this precise bootstrap absence may use the old
    // route; authorization, tenant, validation and other business failures must
    // never be hidden by a compatibility retry.
    const missingByApiAddress = /noexistdata\s*\[\s*apiaddress\s*\]\s*:\s*\/apiengine\/platform-sys-config(?:\b|[/?#])/i
        .test(message);
    const missingByEngineKey = /noexistdata\s*\[\s*apienginekey\s*\]\s*:\s*platform-sys-config(?:\b|$)/i
        .test(message);
    const missingByLegacyTableDiagnostic = message.includes("sys_apiengine")
        && message.includes("platform-sys-config")
        && (
            message.includes("noexistdata")
            || message.includes("不存在的数据")
            || message.includes("不存在")
        );
    return missingByApiAddress
        || missingByEngineKey
        || missingByLegacyTableDiagnostic;
}

function anonymousRequest(url, data) {
    return {
        url,
        data,
        // 系统设置是启动硬依赖；无界等待会让启动层永久停留，因此主路由和兼容路由都必须有相同上限。
        timeout: PLATFORM_BOOTSTRAP_REQUEST_TIMEOUT_MS,
        skipAuthorization: true,
        suppressAuthFailure: true,
        suppressErrorNotification: true
    };
}

export async function postPlatformBootstrapRead(diyCommon, request,
    delay = ms => new Promise(resolve => setTimeout(resolve, ms))) {
    const startedAt = Date.now();
    let result;
    let busyError;
    let seconds;
    try {
        result = await diyCommon.PostAsync(request);
        if (Number(result?.Code) === 1) return result;
        const failure = readPlatformDatabaseFailure(result);
        if (!failure || !RETRYABLE_DATABASE_READS.has(failure.errorCode)
            || failure.retryAfterSeconds <= 0 || failure.retryAfterSeconds > 5) return result;
        seconds = failure.retryAfterSeconds;
    } catch (error) {
        const busy = readApiServiceBusy(error?.response);
        if (!busy || !request.skipAuthorization || busy.retryAfterSeconds <= 0 || busy.retryAfterSeconds > 15
            || ![PLATFORM_SYS_CONFIG_URL, LEGACY_SYS_CONFIG_URL, "/apiengine/platform-os-client-by-domain"].includes(request.url)) throw error;
        seconds = busy.retryAfterSeconds;
        busyError = error;
    }

    // 仅启动阶段的只读请求按后端短暂退避自动尝试一次，沿用原请求的总时间预算。
    const wait = seconds * 1000 + Math.floor(Math.random() * 250);
    const deadline = startedAt + request.timeout;
    if (deadline - Date.now() > wait) {
        await delay(wait);
        const remaining = deadline - Date.now();
        if (remaining > 0) return diyCommon.PostAsync({ ...request, timeout: Math.min(remaining, 10000) });
    }
    if (busyError) throw busyError;
    return result;
}

export async function getPlatformSysConfig(diyCommon, data) {
    let primaryResult;
    try {
        primaryResult = await postPlatformBootstrapRead(diyCommon,
            anonymousRequest(PLATFORM_SYS_CONFIG_URL, data)
        );
    } catch (error) {
        if (!shouldFallbackPlatformSysConfig(error)) throw error;
        return postPlatformBootstrapRead(diyCommon, anonymousRequest(LEGACY_SYS_CONFIG_URL, data));
    }

    if (!shouldFallbackPlatformSysConfig(primaryResult)) return primaryResult;
    return postPlatformBootstrapRead(diyCommon, anonymousRequest(LEGACY_SYS_CONFIG_URL, data));
}

export const platformSysConfigRoutes = Object.freeze({
    primary: PLATFORM_SYS_CONFIG_URL,
    legacyFallback: LEGACY_SYS_CONFIG_URL
});
