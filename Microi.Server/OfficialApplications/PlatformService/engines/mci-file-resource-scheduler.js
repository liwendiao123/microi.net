/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 官方应用：系统日志/监控。Managed；ApiEngineKey: mci-file-resource-scheduler
 * 固定任务由可信 Quartz 宿主调度，不接收管理员 Token 或任意 URL。
 */
/* Version: v1.0.0 */
// Older backends and direct HTTP/V8 calls must fail; never impersonate a scheduler.
return { Code: 0, Msg: 'PUBLIC_RESOURCE_OFFLOAD_NATIVE_SCHEDULER_REQUIRED' };
