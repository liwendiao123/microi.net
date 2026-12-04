import { DiyCommon } from "@/utils/microi.net.import";
import { getPortalFrame } from "./saas-portal-frame.js";

export async function saasPortalRequest(action, input, signal) {
    if (getPortalFrame()) throw new Error("请在主工作台管理子系统。");
    const token = DiyCommon.getToken();
    if (!token) throw new Error("主站登录已失效。");
    const apiBase = DiyCommon.GetApiBase();
    const response = await fetch(`${apiBase}/api/SaasPortal/${action}`, {
        method: input ? "POST" : "GET",
        headers: {
            Authorization: `Bearer ${token}`,
            ...(input ? { "Content-Type": "application/json" } : {})
        },
        body: input ? JSON.stringify(input) : undefined,
        credentials: "omit",
        redirect: "error",
        signal
    });
    if (response.status === 404) throw new Error("当前 API 尚未提供子系统网关。");
    const result = await response.json();
    if (!response.ok || result?.Code !== 1) throw new Error(result?.Msg || "请求子系统网关失败。");
    return result.Data;
}

export async function saasPortalDirectory(action, params = {}) {
    if (getPortalFrame()) throw new Error("请在主工作台管理子系统。");
    const result = await DiyCommon.ApiEngine.Run("platform-enterprise-directory", { Action: action, ...params });
    if (result?.Code !== 1) throw new Error(result?.Msg || "企业目录请求未完成。");
    return result.Data;
}

export function saasPortalRequestId() {
    // 普通 HTTP 站点仍可使用 getRandomValues。请求号只标识本次业务操作。
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
}
