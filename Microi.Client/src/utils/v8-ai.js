import { startRealtimeHub } from "./realtime-connection.js";

function normalizeBase(url) {
    return String(url || "").replace(/\/+$/, "");
}

function resolveUrl(url, apiBase) {
    var value = String(url || "").trim();
    if (/^https?:\/\//i.test(value)) return value;
    return normalizeBase(apiBase) + "/" + value.replace(/^\/+/, "");
}

function sanitizeParam(input) {
    var param = input && typeof input === "object" && !Array.isArray(input)
        ? Object.assign({}, input)
        : {};
    var forbidden = {
        osclient: true,
        currentuserid: true,
        currentusername: true,
        apikey: true,
        endpoint: true,
        serverinternalcall: true,
        headers: true,
        header: true,
        token: true,
        authorization: true,
        source: true
    };
    Object.keys(param).forEach(function (name) {
        if (forbidden[String(name).toLowerCase()]) delete param[name];
    });
    // 这个Source是强类型资产引用，不是AI来源/身份覆盖；仅按固定动作重新投影三字段。
    if (param.Action === "InspectTimelineSource" && input?.Source && typeof input.Source === "object") {
        param.Source = { NativeTaskId: input.Source.NativeTaskId, OutputIndex: input.Source.OutputIndex, ExpectedSha256: input.Source.ExpectedSha256 };
    }
    if (param.Action === "InspectPrivateAudioAsset" && input?.Source && typeof input.Source === "object") {
        param.Source = {};
        ["FormEngineKey", "FormDataId", "FieldId", "SysMenuId", "AttachmentId", "UploadProof"].forEach(function (key) { param.Source[key] = input.Source[key]; });
    }
    return param;
}

function parseJsonResult(value) {
    if (value && typeof value === "object") return value;
    try {
        return JSON.parse(String(value || ""));
    } catch (error) {
        return { Code: 0, Data: null, Msg: String(value || "AI 服务未返回有效 JSON。") };
    }
}

function toHeaderObject(headers) {
    var result = {};
    if (!headers) return result;
    if (typeof headers.forEach === "function") {
        headers.forEach(function (value, name) { result[name] = value; });
        return result;
    }
    Object.keys(headers).forEach(function (name) { result[name] = headers[name]; });
    return result;
}

function appendQuery(url, param) {
    var query = new URLSearchParams();
    Object.keys(param || {}).forEach(function (name) {
        var value = param[name];
        if (value === undefined || value === null || typeof value === "object") return;
        query.append(name, String(value));
    });
    var text = query.toString();
    return text ? url + (url.indexOf("?") >= 0 ? "&" : "?") + text : url;
}

function parseSseBlock(block) {
    var eventName = "message";
    var data = [];
    String(block || "").split("\n").forEach(function (line) {
        if (line.indexOf("event:") === 0) eventName = line.substring(6).trim() || "message";
        if (line.indexOf("data:") === 0) data.push(line.substring(5).replace(/^ /, ""));
    });
    return { event: eventName, data: data.join("\n") };
}

/**
 * 创建浏览器端 V8.AI。认证头、租户和 Token 轮换由宿主提供，调用代码不能覆盖。
 */
export function createV8AI(options = {}) {
    var http = options.http;
    var fetchAdapter = options.fetchAdapter
        || (typeof fetch === "function" ? fetch.bind(globalThis) : null);

    async function request(endpoint, dynamicParam, forcedMethod) {
        if (!http) throw new Error("V8.AI 缺少 V8.Http 宿主。");
        var param = sanitizeParam(dynamicParam);
        var method = String(forcedMethod || param.Method || "POST").toUpperCase();
        delete param.Method;
        var text = method === "GET"
            ? await http.Get({ Url: endpoint, GetParam: param })
            : await http.Post({ Url: endpoint, PostParam: param, ParamType: "json" });
        return parseJsonResult(text);
    }

    function requestRuntime(action, dynamicParam, forcedMethod) {
        var param = Object.assign({}, dynamicParam || {}, { Action: action });
        return request("/apiengine/platform-ai-runtime", param, forcedMethod);
    }

    async function signalRChat(param, onChunk, callOptions = {}) {
        if (typeof onChunk !== "function") throw new Error("必须传入 AI 分片回调。");
        var signal = callOptions.Signal || callOptions.signal;
        signal?.throwIfAborted();
        const apiBase = options.getApiBase?.();
        const identity = options.getRealtimeIdentity?.();
        const initialToken = options.getPlatformContext?.()?.requestToken;
        // 宿主能区分租户和账号时允许同一登录身份续签，独立调用方只能复用原令牌。
        function isCurrent() {
            if (signal?.aborted || options.getApiBase?.() !== apiBase) return false;
            const current = options.getRealtimeIdentity?.();
            const token = options.getPlatformContext?.()?.requestToken;
            if (!identity?.userId || !identity?.osClient) return token === initialToken;
            return !!token && current?.userId === identity.userId && current?.osClient === identity.osClient;
        }
        var signalR = options.signalR || await import("@microsoft/signalr");
        signal?.throwIfAborted();
        if (!isCurrent()) throw new Error("AI 连接的登录身份已变更。");
        const connection = await startRealtimeHub(signalR, transport => {
            const context = options.getPlatformContext?.() || {};
            return new signalR.HubConnectionBuilder()
                .withUrl(resolveUrl("/api-engine-realtime", apiBase), {
                    ...transport,
                    headers: context.headers || {},
                    accessTokenFactory: () => String(context.requestToken || "").replace(/^Bearer\s+/i, "")
                }).build();
        }, isCurrent);
        var text = "", result = null, receipt = null, done = false, failed = false, queue = Promise.resolve(), subscription;
        var abort;
        try {
            signal?.throwIfAborted();
            if (!isCurrent()) throw new Error("AI 连接的登录身份已变更。");
            await new Promise((resolve, reject) => {
                abort = () => { subscription?.dispose(); reject(signal.reason || new Error("AI 请求已取消。")); };
                signal?.addEventListener("abort", abort, {once:true});
                // 不自动重连或重放推理；一次订阅只对应一个真实模型请求。
                subscription = connection.stream("ChatAIStream", sanitizeParam(param)).subscribe({
                    next: item => { queue = queue.then(async () => {
                        if (done) return;
                        var event = item.event, data = item.data;
                        await callOptions.onEvent?.(event, data);
                        if (event === "message") { text += data; await onChunk(data); }
                        else if (event === "receipt") receipt = JSON.parse(data);
                        else if (event === "result" && !failed) result = {Code:1,Data:JSON.parse(data),Msg:""};
                        else if (event === "error") { failed = true; result = {Code:0,Data:text || null,Msg:data}; }
                        else if (event === "done") done = true;
                    }); queue.catch(reject); },
                    error: reject,
                    complete: () => { queue.then(resolve, reject); }
                });
            });
            if (!done || !result) result = {Code:0,Data:text || null,Msg:"AI 实时流未返回完整结果，请核对已有回执。"};
            if (receipt) result.DataAppend = receipt;
            return result;
        } finally {
            signal?.removeEventListener("abort", abort);
            subscription?.dispose();
            await connection.stop();
        }
    }

    async function stream(endpoint, dynamicParam, onChunkReceived, streamOptions) {
        if (typeof onChunkReceived !== "function") {
            throw new Error("V8.AI 流式调用必须传入 onChunkReceived 回调函数。");
        }
        if (!fetchAdapter) throw new Error("当前浏览器不支持 V8.AI 流式调用。");

        var param = sanitizeParam(dynamicParam);
        var callOptions = streamOptions || {};
        var method = String(callOptions.Method || param.Method || "POST").toUpperCase();
        delete param.Method;
        var apiBase = typeof options.getApiBase === "function" ? options.getApiBase() : "";
        var url = resolveUrl(endpoint, apiBase);
        var platformContext = typeof options.getPlatformContext === "function"
            ? (options.getPlatformContext() || {})
            : {};
        var headers = Object.assign({}, platformContext.headers || {});
        var init = {
            method: method,
            headers: headers,
            signal: callOptions.Signal || callOptions.signal
        };
        if (method === "GET") {
            url = appendQuery(url, param);
        } else {
            headers["Content-Type"] = "application/json";
            init.body = JSON.stringify(param);
        }

        var response = await fetchAdapter(url, init);
        if (typeof options.onPlatformResponse === "function") {
            options.onPlatformResponse(
                toHeaderObject(response.headers),
                platformContext.requestToken);
        }
        if (!response.ok) {
            var errorText = await response.text();
            var errorResult = parseJsonResult(errorText);
            return errorResult && typeof errorResult.Code === "number"
                ? errorResult
                : { Code: 0, Data: null, Msg: errorText || ("AI 请求失败（HTTP " + response.status + "）") };
        }
        if (!response.body || typeof response.body.getReader !== "function") {
            return { Code: 0, Data: null, Msg: "当前浏览器无法读取 AI 流式响应。" };
        }

        var reader = response.body.getReader();
        var decoder = new TextDecoder("utf-8");
        var buffer = "";
        var fullText = "";
        var finalResult = null;
        var receipt = null;
        var failed = false;
        var completed = false;

        async function consume(block) {
            if (completed) return;
            var eventData = parseSseBlock(block);
            if (typeof callOptions.onEvent === "function") await callOptions.onEvent(eventData.event, eventData.data);
            if (eventData.event === "message") {
                fullText += eventData.data;
                await onChunkReceived(eventData.data);
            } else if (eventData.event === "result" && !failed) {
                var data = eventData.data;
                try { data = JSON.parse(data); } catch (error) {}
                finalResult = { Code: 1, Data: data, Msg: "" };
            } else if (eventData.event === "error") {
                failed = true;
                finalResult = { Code: 0, Data: fullText || null, Msg: eventData.data || "AI 流式调用失败。" };
            } else if (eventData.event === "receipt") {
                try { receipt = JSON.parse(eventData.data); } catch (_) {}
            } else if (eventData.event === "done") {
                completed = true;
            }
        }

        // CRLF 可以跨网络块；只在完整行处移除 CR，不能把半个 CRLF 变成两个换行。
        var blockLines = [];
        async function line(value) {
            if (value === "") {
                if (blockLines.length) await consume(blockLines.join("\n"));
                blockLines = [];
            } else blockLines.push(value);
        }
        try { while (!completed) {
            var read = await reader.read();
            buffer += decoder.decode(read.value || new Uint8Array(), { stream: !read.done });
            var boundary = buffer.indexOf("\n");
            while (boundary >= 0) {
                await line(buffer.substring(0, boundary).replace(/\r$/, ""));
                buffer = buffer.substring(boundary + 1);
                boundary = buffer.indexOf("\n");
            }
            if (read.done) break;
        }
        if (buffer) await line(buffer.replace(/\r$/, ""));
        await line("");
        } finally {
            await reader.cancel().catch(() => {});
            reader.releaseLock();
        }
        // EOF、心跳和 done 都不能证明模型成功；必须同时取得成功结果和终态。
        if (!completed || !finalResult) finalResult = { Code: 0, Data: fullText || null, Msg: "AI 事件流未返回完整结果，请核对已收到的回执；不会自动重试。" };
        if (receipt) finalResult.DataAppend = receipt;
        return finalResult;
    }

    var api = {
        Chat: function (param) { return requestRuntime("Chat", param); },
        ChatSignalR: signalRChat,
        ChatGet: function (param) { return requestRuntime("Chat", param, "GET"); },
        ChatStream: function (param, onChunk, callOptions) {
            return stream("/api/Ai/ChatStream", param, onChunk, callOptions);
        },
        RecognizeIntent: function (param) { return requestRuntime("RecognizeIntent", param); },
        NL2SQL: function (param) { return requestRuntime("NL2SQL", param); },
        NL2V8: function (param) { return requestRuntime("NL2V8EngineSync", param); },
        NL2V8Stream: function (param, onChunk, callOptions) {
            return stream("/api/Ai/NL2V8Engine", param, onChunk, callOptions);
        },
        CreateMiniMaxVideo: function (param) { return request("/api/Ai/CreateMiniMaxVideo", param); },
        GetMiniMaxTokenPlanRemains: function (param) {
            return request("/api/Ai/GetMiniMaxTokenPlanRemains", param, "GET");
        },
        GetMiniMaxVideoTask: function (param) { return request("/api/Ai/GetMiniMaxVideoTask", param); },
        GetMiniMaxVideoFile: function (param) { return request("/api/Ai/GetMiniMaxVideoFile", param); },
        PersistMiniMaxVideoFile: function (param) { return request("/api/Ai/PersistMiniMaxVideoFile", param); },
        GetMiniMaxMusicTask: function (param) { return request("/api/Ai/GetMiniMaxMusicTask", param, "GET"); },
        RecoverMiniMaxMusicTask: function (param) { return request("/api/Ai/RecoverMiniMaxMusicTask?taskId=" + encodeURIComponent(param?.taskId || param?.TaskId || ""), {}); },
        GenerateMiniMaxMusic: function (param) { return request("/api/Ai/GenerateMiniMaxMusic", param); },
        GenerateMiniMaxSpeech: function (param) { return request("/api/Ai/GenerateMiniMaxSpeech", param); }
    };
    // 复用已安装 AI 应用的 Managed 编排，统一暴露工作台全部图像/目录能力。
    ["GetMediaModels", "ListModels", "GetLocalMediaModels", "QueueLocalMedia", "GetLocalMediaTask", "GetTimelineExportCapabilities", "InspectTimelineSource", "InspectPrivateAudioAsset", "QueueTimelineExport", "GetTimelineExportTask", "GenerateMiniMaxImage", "GetMiniMaxImageTask", "RecoverMiniMaxImageTask", "ProcessImage", "ListConversationSummaries", "GetConversationRecords", "UpdateConversationTitle"].forEach(function (action) {
        api[action] = function (param) { return requestRuntime(action, param); };
    });
    api.GenerateImage = api.GenerateMiniMaxImage;
    api.EditImage = api.GenerateMiniMaxImage;
    api.ChatAsync = api.Chat;
    api.RecognizeIntentAsync = api.RecognizeIntent;
    api.NL2SQLAsync = api.NL2SQL;
    api.NL2V8Async = api.NL2V8;
    api.CreateMiniMaxVideoAsync = api.CreateMiniMaxVideo;
    api.GetMiniMaxTokenPlanRemainsAsync = api.GetMiniMaxTokenPlanRemains;
    api.GetMiniMaxVideoTaskAsync = api.GetMiniMaxVideoTask;
    api.GetMiniMaxVideoFileAsync = api.GetMiniMaxVideoFile;
    api.PersistMiniMaxVideoFileAsync = api.PersistMiniMaxVideoFile;
    api.GetMiniMaxMusicTaskAsync = api.GetMiniMaxMusicTask;
    api.RecoverMiniMaxMusicTaskAsync = api.RecoverMiniMaxMusicTask;
    api.GenerateMiniMaxMusicAsync = api.GenerateMiniMaxMusic;
    api.GenerateMiniMaxSpeechAsync = api.GenerateMiniMaxSpeech;
    Object.keys(api).filter(name => !name.endsWith("Async")).forEach(name => { api[name + "Async"] = api[name]; });
    return api;
}

export default createV8AI;
