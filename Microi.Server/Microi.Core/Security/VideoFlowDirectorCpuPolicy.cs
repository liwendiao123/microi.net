using System;
using System.Globalization;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>
    /// CPU 导演端点的有限并发政策。只由配置主租户的受控 SaaS 字段读取，
    /// 请求、模型正文和子租户配置不能放大整个服务的资源上限。
    /// </summary>
    public static class VideoFlowDirectorCpuPolicy
    {
        public const string Field = "AiVideoFlowCpuConcurrency";
        public const int MaximumConcurrency = 4;

        /// <summary>旧库/空值保持单路；无效非空配置失败关闭，不截断、钳制或读取业务环境变量。</summary>
        public static int ReadConcurrency(JObject coordinator)
        {
            var value = coordinator?[Field];
            if (value == null || value.Type == JTokenType.Null) return 1;
            int concurrency;
            if (value.Type == JTokenType.Integer)
            {
                var number = value.Value<long>();
                if (number < 1 || number > MaximumConcurrency)
                    throw new InvalidOperationException("VideoFlowModelCpuConcurrencyInvalid");
                concurrency = (int)number;
            }
            else if (value.Type == JTokenType.String
                && int.TryParse(value.Value<string>(), NumberStyles.None, CultureInfo.InvariantCulture, out concurrency)
                && concurrency.ToString(CultureInfo.InvariantCulture) == value.Value<string>())
            {
                if (concurrency < 1 || concurrency > MaximumConcurrency)
                    throw new InvalidOperationException("VideoFlowModelCpuConcurrencyInvalid");
            }
            else throw new InvalidOperationException("VideoFlowModelCpuConcurrencyInvalid");
            return concurrency;
        }
    }
}
