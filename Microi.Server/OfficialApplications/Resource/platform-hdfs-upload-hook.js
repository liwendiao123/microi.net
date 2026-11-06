/* OFFICIAL_CREATE_IF_MISSING_API_ENGINE_NOTICE_V1
 * 【租户个性化接口：官方升级不会覆盖】
 * 所属官方应用：系统设置
 * ApiEngineKey：platform-hdfs-upload-hook
 * 此接口仅在首次安装时创建，之后归当前租户维护；官方更新或重新安装不得覆盖。
 */

/*
 * V8 ApiEngine
 * ApiEngineKey: platform-hdfs-upload-hook
 * Version: v1.0.7
 * Function:
 * - 上传成功后扩展返回值，当前租户的自定义代码在应用升级时保留。返回Code=1使用原上传结果，或通过UploadResult返回扩展后的完整结果。
 * - 示例放在功能注释中，避免重新生成首部所有权提示时丢失；默认执行代码仍不修改上传结果。
 * 示例：var result = JSON.parse(JSON.stringify(V8.Param.Result));
 * var rows = Array.isArray(result.Data) ? result.Data : [result.Data];
 * for (var i = 0; i < rows.length; i++) rows[i].BusinessTag = 'example';
 * return { Code: 1, UploadResult: result };
 */

return { Code : 1 };
