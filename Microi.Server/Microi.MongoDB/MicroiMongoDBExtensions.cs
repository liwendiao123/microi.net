using System;
using Microsoft.Extensions.DependencyInjection;

namespace Microi.net
{
    public static class MicroiMongoDBExtensions
    {
        public static IServiceCollection AddMicroiMongoDB(this IServiceCollection services)
        {
            try
            {
                services.AddSingleton<IMongoDB, V8MongoDB>();
                // 只对提供正常宿主生命周期的 API 批量计次，普通 MongoDB 写入仍使用原入口。
                services.AddSingleton<ApiCallCountBuffer>();
                services.AddSingleton<IApiCallCountRecorder>(provider => provider.GetRequiredService<ApiCallCountBuffer>());
                services.AddHostedService<ApiCallCountBuffer>(provider => provider.GetRequiredService<ApiCallCountBuffer>());
                // 准入状态保存在 MongoDB，所有 API 节点共享维护租约与在途请求计数。
                services.AddSingleton<IManagedStorageAdmissionStore, MongoManagedStorageAdmissionStore>();
                services.AddSingleton<IMemoryIncidentRepository>(provider => (V8MongoDB)provider.GetRequiredService<IMongoDB>());
                // 固定宿主采样仓储与既有 Mongo 连接池共用；不向普通 V8 开放遥测集合。
                services.AddSingleton<IFrameworkResourceTelemetryRepository>(provider => (V8MongoDB)provider.GetRequiredService<IMongoDB>());
                Console.WriteLine($"Microi：【✅成功】【{DateTime.Now:yyyy-MM-dd HH:mm:ss}】注入【MongoDB】插件成功！");
                return services;
            }
            catch (Exception ex)
            {
                Console.WriteLine($"Microi：【❌Error】【{DateTime.Now:yyyy-MM-dd HH:mm:ss}】注入【MongoDB】插件失败：{ex.Message}");
                return services;
            }
        }
    }
}
