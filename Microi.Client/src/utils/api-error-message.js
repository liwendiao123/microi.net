const httpFailureMessages = {
    408: "请求超时，请稍后重试。",
    429: "请求过于频繁，请稍后重试。",
    500: "后端服务处理请求时发生异常，请稍后重试。",
    502: "网关未能连接到后端 API 服务，请稍后重试。",
    503: "后端 API 服务暂时不可用，请稍后重试。",
    504: "网关等待后端 API 服务响应超时，请稍后重试。"
};

export function readApiServiceBusy(response) {
    const data = response?.data;
    const append = data?.DataAppend;
    if (Number(response?.status) !== 503 || Number(data?.Code) !== 0 || append?.Busy !== true) return null;
    const message = typeof data.Msg === "string" ? data.Msg.trim() : "";
    const seconds = Number(append.RetryAfterSeconds);
    return {
        reason: message || (append.LimitType === "ProcessMemory"
            ? "当前服务节点内存压力较高，已暂时停止接收新请求，请稍后重试。"
            : httpFailureMessages[503]),
        retryAfterSeconds: Number.isFinite(seconds) && seconds > 0 ? Math.min(300, Math.ceil(seconds)) : 0
    };
}

export function formatApiErrorMessage(error) {
    const response = error?.response;
    const busy = readApiServiceBusy(response);
    if (busy) return busy.reason;
    const status = Number(response?.status);
    if (status >= 500) return httpFailureMessages[status] || "后端 API 服务暂时不可用，请稍后重试。";
    const message = response?.data?.Msg;
    if (typeof message === "string" && message.trim()) return message.trim();
    if (httpFailureMessages[status]) return httpFailureMessages[status];
    if (error?.code === "ECONNABORTED" || error?.code === "ETIMEDOUT") return httpFailureMessages[408];
    if (error?.code === "ERR_NETWORK") return "无法连接后端 API 服务，请检查网络后重试。";
    return error?.message || "请求失败，请稍后重试。";
}
