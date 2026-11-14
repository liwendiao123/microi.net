using System;
using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public partial class V8Method
    {
        /// <summary>仅固定受管引擎可提交本人已确认作品的公有副本任务。</summary>
        public Task<DosResult> PublishOwnedWorkFile(dynamic parameters) => OwnedWorkPublication("Publish", (object)parameters);
        /// <summary>读取本人来源授权摘要或同一发布请求；不会自动入队。</summary>
        public Task<DosResult> InspectOwnedWorkPublication(dynamic parameters) => OwnedWorkPublication("Inspect", (object)parameters);
        /// <summary>业务已先隐藏后，精确撤回本次公有副本；保留私有原件。</summary>
        public Task<DosResult> WithdrawOwnedWorkPublication(dynamic parameters) => OwnedWorkPublication("Withdraw", (object)parameters);

        private async Task<DosResult> OwnedWorkPublication(string action, object value)
        {
            var denied = ResolveTrustedManagedCurrentUser(OwnedWorkPublicationBackgroundTaskService.EngineKey, true, 0, out var tenant, out var user);
            if (denied != null) return denied;
            try
            {
                var request = value as JObject ?? (value == null ? new JObject() : JObject.FromObject(value));
                OwnedWorkPublicationBackgroundTaskService.ValidateRequest(action, request);
                var runtime = MicroiEngine.TryGetService<IOwnedWorkPublicationRuntime>();
                if (runtime == null) return new DosResult(0, null, "OwnedPublicationRuntimeUnavailable");
                return await runtime.ExecuteAsync(tenant, user, action, request, CancellationToken.None).ConfigureAwait(false);
            }
            catch (Exception)
            {
                // 不让底层异常中的 SQL、对象路径、签名或存储配置进入可编辑 V8。
                return new DosResult(0, null, "OwnedPublicationRequestRejected");
            }
        }
    }
}
