/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 【极重要：这是官方应用托管接口，禁止直接承载个性化代码】
 * 所属官方应用：SaaS引擎
 * ApiEngineKey：platform-ocr-recognize
 * 从可信吾码官方应用源安装、更新或重新安装“SaaS引擎”，都会以官方源码恢复此 Managed 接口。
 * 强烈建议仅修改该应用声明的 CreateIfMissing 个性化 Hook；若当前阶段没有 Hook，
 * 请新增独立租户接口并由官方接口通过受支持扩展点调用，禁止直接修改本接口。
 */

/*
 * V8 ApiEngine
 * ApiEngineKey: platform-ocr-recognize
 * Version: v1.0.5
 * Function:
 * - 统一图片、PDF与受控视频OCR，支持持久任务提交、本人状态与结果查询，保留同步兼容入口。
 */

/* LEGACY_ROUTE_ACTIONS_V1:BEGIN */
// 宿主提供的实际路径固定旧动作；正文 Action 不能把读接口变成写接口。
var legacyRouteActions = {
  "/api/ocr/recognize": "Recognize"
};
var legacyRequestPath = String((V8.Param || {})._RequestPath || '').split('?')[0].replace(/--OsClient--[^/]*--$/i, '').toLowerCase();
if (Object.prototype.hasOwnProperty.call(legacyRouteActions, legacyRequestPath)) {
  V8.Param.Action = legacyRouteActions[legacyRequestPath];
}
/* LEGACY_ROUTE_ACTIONS_V1:END */
/* V8 ApiEngine | ApiEngineKey: platform-ocr-recognize | Version: v1.0.0 */
// 长识别沿平台已有的持久任务协议执行；不能把请求超时当作识别失败后自动重发。
var ocrParam = V8.Param || {};
var ocrAction = String(ocrParam.Action || "Recognize").toLowerCase();
var ocrImageProtocol = (ocrAction === "describe" || ocrParam.ImagePreprocess != null) && V8.OCR
    ? Number(V8.OCR.ImagePreprocessProtocolVersion || 0) : 0;
if (ocrAction === "describe") {
    return { Code: 1, Data: {
        Protocol: "Microi.OCR/2",
        SupportsBackgroundTasks: !!V8.Method.ManageBackgroundTask,
        VideoProtocolVersion: V8.OCR ? Number(V8.OCR.VideoProtocolVersion || 0) : 0,
        ImagePreprocessProtocolVersion: ocrImageProtocol,
        Actions: ["Recognize", "Submit", "Status", "Result"],
        MaximumInlineTaskBase64Characters: 2796204,
        RequiresVideoProtocolVersion: 1,
        AsyncStoresInputAndResultInOwnerScopedTask: true
    } };
}
var ocrImageOptions;
if ((ocrAction === "recognize" || ocrAction === "submit") && ocrParam.ImagePreprocess != null) {
    if (ocrImageProtocol !== 1)
        return { Code: 0, Msg: "当前后端未安装 OCR 图片预处理协议 v1。" };
    if (ocrParam.Video || ocrParam.RasterizePdf === true || ocrParam.PdfRotation != null
        || ocrParam.UseDocOrientationClassify === true || ocrParam.UseDocUnwarping === true)
        return { Code: 0, Msg: "OCR 图片预处理不能组合视频、PDF、自动文档旋转或展平。" };
    // 将 CLR 对象归一到有界 JSON，再固定字段顺序，使后台幂等摘要绑定同一组实际选项。
    var imageJson = JSON.stringify(ocrParam.ImagePreprocess);
    if (!imageJson || imageJson.length > 512) return { Code: 0, Msg: "OCR 图片预处理参数无效。" };
    var imageOptions = JSON.parse(imageJson);
    var imageKeys = ["Crop", "Rotation", "UpscaleSmallText"];
    if (!imageOptions || typeof imageOptions !== "object" || Array.isArray(imageOptions)
        || Object.keys(imageOptions).some(function (key) { return imageKeys.indexOf(key) < 0; }))
        return { Code: 0, Msg: "OCR 图片预处理参数无效。" };
    ocrImageOptions = {};
    if (Object.prototype.hasOwnProperty.call(imageOptions, "Crop")) {
        var crop = imageOptions.Crop;
        var cropKeys = ["X", "Y", "Width", "Height"];
        if (!crop || typeof crop !== "object" || Object.keys(crop).length !== 4
            || cropKeys.some(function (key, index) {
                return !Number.isSafeInteger(crop[key]) || crop[key] < (index < 2 ? 0 : 1) || crop[key] > 8192;
            }))
            return { Code: 0, Msg: "OCR 图片裁剪需提供有效 X、Y、Width、Height 像素。" };
        ocrImageOptions.Crop = { X: crop.X, Y: crop.Y, Width: crop.Width, Height: crop.Height };
    }
    if (Object.prototype.hasOwnProperty.call(imageOptions, "Rotation")) {
        if ([0, 90, 180, 270].indexOf(imageOptions.Rotation) < 0)
            return { Code: 0, Msg: "OCR 图片 Rotation 只接受 0、90、180 或 270。" };
        ocrImageOptions.Rotation = imageOptions.Rotation;
    }
    if (Object.prototype.hasOwnProperty.call(imageOptions, "UpscaleSmallText")) {
        if (typeof imageOptions.UpscaleSmallText !== "boolean")
            return { Code: 0, Msg: "OCR 图片 UpscaleSmallText 必须是布尔值。" };
        if (imageOptions.UpscaleSmallText) ocrImageOptions.UpscaleSmallText = true;
    }
    if (Object.keys(ocrImageOptions).length === 0)
        return { Code: 0, Msg: "OCR 图片预处理需提供裁剪、已知方向或开启小字放大。" };
}
if (ocrAction === "status" || ocrAction === "result") {
    var ocrTaskId = String(ocrParam.TaskId || "").trim();
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(ocrTaskId)) return { Code: 0, Msg: "OCR 任务编号无效。" };
    var ocrDetail = V8.Method.ManageBackgroundTask({ Action: "Detail", Id: ocrTaskId });
    if (!ocrDetail || ocrDetail.Code != 1 || !ocrDetail.Data)
        return { Code: 0, Msg: "未找到属于当前用户的 OCR 任务。" };
    var ocrTask = ocrDetail.Data;
    if (String(ocrTask.ApiEngineKey || "") !== "platform-ocr-recognize")
        return { Code: 0, Msg: "该任务不是 OCR 识别任务。" };
    var ocrTaskState = String(ocrTask.Status || "");
    if (ocrAction === "result" && (ocrTaskState === "Succeeded" || ocrTaskState === "Failed")) {
        var ocrTaskResult = ocrTask.Result;
        if (ocrTaskResult && ocrTaskResult.Code !== undefined
            && isFinite(Number(ocrTaskResult.Code))) return ocrTaskResult;
        return { Code: 0, Msg: "OCR 任务未产生可读取的识别结果。",
            Data: { TaskId: ocrTaskId, Status: ocrTaskState } };
    }
    var ocrTerminal = ocrTaskState === "Succeeded" || ocrTaskState === "Failed"
        || ocrTaskState === "Cancelled" || ocrTaskState === "Interrupted";
    return { Code: ocrAction === "status" ? 1 : (ocrTerminal ? 0 : 2),
        Data: { TaskId: ocrTaskId, Status: ocrTaskState, Completed: ocrTerminal,
            Progress: ocrTask.Progress, ProgressMode: ocrTask.ProgressMode },
        Msg: ocrTerminal ? "OCR 任务已结束。" : "OCR 任务正在处理，请按原任务编号查询。" };
}
if (ocrAction === "submit") {
    if (ocrParam.Video && (!V8.OCR || Number(V8.OCR.VideoProtocolVersion || 0) !== 1))
        return { Code: 0, Msg: "当前后端未安装 OCR 视频协议 v1，视频任务未提交。" };
    var ocrRequestId = String(ocrParam.RequestId || "").trim();
    var ocrUserId = V8.CurrentUser && String(V8.CurrentUser.Id || "");
    if (!ocrUserId) return { Code: 1001, Msg: "请登录后提交 OCR 任务。" };
    if (!/^[A-Za-z0-9_-]{8,100}$/.test(ocrRequestId)) return { Code: 0, Msg: "请提供稳定且有效的 RequestId。" };
    var ocrInput = { Action: "Recognize" };
    var ocrInputKeys = ["FileByteBase64", "FileName", "UseDocOrientationClassify", "UseDocUnwarping",
        "UseTextlineOrientation", "TextRecScoreThresh", "ReturnWordBox", "RasterizePdf", "PdfRotation", "Video"];
    for (var ocrInputIndex = 0; ocrInputIndex < ocrInputKeys.length; ocrInputIndex++) {
        var ocrInputKey = ocrInputKeys[ocrInputIndex];
        if (ocrParam[ocrInputKey] !== undefined && ocrParam[ocrInputKey] !== null)
            ocrInput[ocrInputKey] = ocrParam[ocrInputKey];
    }
    if (ocrImageOptions) ocrInput.ImagePreprocess = ocrImageOptions;
    if (ocrInput.FileByteBase64 !== undefined) ocrInput.FileByteBase64 = String(ocrInput.FileByteBase64);
    if (String(ocrInput.FileName || "").length > 255) return { Code: 0, Msg: "OCR 文件名过长。" };
    if (ocrInput.FileName !== undefined) ocrInput.FileName = String(ocrInput.FileName);
    if (ocrInput.Video) {
        var ocrVideoKeys = ["TimesSeconds", "FrameIndices", "StartSeconds", "EndSeconds",
            "IntervalSeconds", "MaxFrames", "SourceKey", "File", "SkipDuplicateFrames"];
        var ocrFileKeys = ["FilePathName", "ResourceKind", "ResourceId", "FormEngineKey",
            "FormDataId", "FieldId", "SysMenuId", "_TableChildAuth"];
        var ocrVideoNames = Object.keys(ocrInput.Video);
        for (var ocrVideoIndex = 0; ocrVideoIndex < ocrVideoNames.length; ocrVideoIndex++)
            if (ocrVideoKeys.indexOf(ocrVideoNames[ocrVideoIndex]) < 0)
                return { Code: 0, Msg: "视频选项包含不支持的字段。" };
        var ocrFileNames = Object.keys(ocrInput.Video.File || {});
        for (var ocrFileIndex = 0; ocrFileIndex < ocrFileNames.length; ocrFileIndex++)
            if (ocrFileKeys.indexOf(ocrFileNames[ocrFileIndex]) < 0)
                return { Code: 0, Msg: "视频附件上下文包含不支持的字段。" };
        if (JSON.stringify(ocrInput.Video).length > 32768)
            return { Code: 0, Msg: "视频任务元数据超过预算。" };
    }
    // 限制队列中的内联文件体积；大视频必须用已授权的私有附件引用，避免 SQL/JSON 大对象膨胀。
    if (String(ocrInput.FileByteBase64 || "").length > 2796204)
        return { Code: 0, Msg: "异步任务的内联文件最多约 2MB，大视频请使用私有附件引用。" };
    if (!ocrInput.FileByteBase64 && !(ocrInput.Video && (ocrInput.Video.File || ocrInput.Video.SourceKey)))
        return { Code: 0, Msg: "请提供 OCR 文件或已授权的视频来源。" };
    var ocrSerializedInput = JSON.stringify(ocrInput);
    if (ocrSerializedInput.length > 2828972) return { Code: 0, Msg: "OCR 任务输入超过持久化预算。" };
    var ocrInputHash = V8.EncryptHelper.Sha256Hex(ocrSerializedInput);
    var ocrQueued = V8.Method.ManageBackgroundTask({
        Action: "RunApiEngine",
        TargetApiEngineKey: "platform-ocr-recognize",
        Title: "OCR 识别",
        Param: ocrInput,
        Options: { IdempotencyKey: "OCR:" + ocrUserId + ":" + ocrRequestId,
            ConcurrencyKey: "OCR", MaxAttempts: 1, RetryOnFailure: false, BusinessId: ocrInputHash }
    });
    if (!ocrQueued || ocrQueued.Code != 1 || !ocrQueued.Data)
        return ocrQueued || { Code: 0, Msg: "OCR 后台任务提交失败。" };
    if (String(ocrQueued.Data.BusinessId || "") !== ocrInputHash)
        return { Code: 0, Msg: "同一 RequestId 已用于不同的 OCR 输入，请先查询原任务。" };
    return { Code: 2, Data: { TaskId: ocrQueued.Data.Id, Status: ocrQueued.Data.Status,
        RequestId: ocrRequestId, Persisted: true }, Msg: "OCR 任务已持久化，请按原任务编号查询结果。" };
}
if (ocrAction !== "recognize") return { Code: 0, Msg: "不支持的 OCR 动作。" };
if (ocrParam.Video && (!V8.OCR || Number(V8.OCR.VideoProtocolVersion || 0) !== 1))
    return { Code: 0, Msg: "当前后端未安装 OCR 视频协议 v1。" };

var beforeHook = V8.ApiEngine.Run("platform-runtime-custom-hook", {
    Stage: "BeforeOcrRecognize",
    SourceApiEngineKey: "platform-ocr-recognize",
    Action: "Recognize"
});
if (!beforeHook || beforeHook.Code != 1) return beforeHook || { Code: 0, Msg: "OCR 个性化 Hook 未返回结果。" };

// 文件 Base64、识别原文、供应商地址和密钥绝不传入租户 Hook。
var result = await V8.OCR.Recognize(V8.Param || {});
var afterHook = V8.ApiEngine.Run("platform-runtime-custom-hook", {
    Stage: "AfterOcrRecognize",
    SourceApiEngineKey: "platform-ocr-recognize",
    Action: "Recognize",
    ResultCode: result ? result.Code : 0
});
if (!afterHook || afterHook.Code != 1) return afterHook || { Code: 0, Msg: "OCR 个性化 Hook 未返回结果。" };
return result;
