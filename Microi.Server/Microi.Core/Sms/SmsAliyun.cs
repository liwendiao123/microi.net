using System;
using System.Collections.Generic;
using AlibabaCloud.TeaUtil.Models;
using Dos.Common;
using Tea;

namespace Microi.net
{
    /// <summary>
    /// 
    /// </summary>
    public class SmsAliyun : ISms
    {

        /// <summary>
        /// 使用 AK & SK 初始化账号Client
        /// </summary>
        /// <param name="accessKeyId"></param>
        /// <param name="accessKeySecret"></param>
        /// <returns></returns>
        public static AlibabaCloud.SDK.Dysmsapi20170525.Client CreateClient(string accessKeyId, string accessKeySecret)
        {
            AlibabaCloud.OpenApiClient.Models.Config config = new AlibabaCloud.OpenApiClient.Models.Config
            {
                // 必填，您的 AccessKey ID
                AccessKeyId = accessKeyId,
                // 必填，您的 AccessKey Secret
                AccessKeySecret = accessKeySecret,
            };
            // Endpoint 请参考 https://api.aliyun.com/product/Dysmsapi
            config.Endpoint = "dysmsapi.aliyuncs.com";
            return new AlibabaCloud.SDK.Dysmsapi20170525.Client(config);
        }

        /// <summary>
        /// 
        /// </summary>
        /// <param name="param"></param>
        /// <returns></returns>
        public DosResult Send(SmsParam param)
        {
            // 凭据由租户后端私有设置传入，不读取生产环境变量，不输出凭据或签名请求。
            AlibabaCloud.SDK.Dysmsapi20170525.Client client = CreateClient(param.AccessKeyId, param.AccessKeySecret);
            AlibabaCloud.SDK.Dysmsapi20170525.Models.SendSmsRequest sendSmsRequest = new AlibabaCloud.SDK.Dysmsapi20170525.Models.SendSmsRequest();
            RuntimeOptions runtime = new RuntimeOptions();
            // 供应商 TLS 属于可信网络边界，V8 业务脚本不能关闭证书校验。
            runtime.IgnoreSSL = false;
            sendSmsRequest.PhoneNumbers = param.PhoneNumbers;
            sendSmsRequest.SignName = param.SignName;
            sendSmsRequest.TemplateCode = param.TemplateCode;
            sendSmsRequest.TemplateParam = param.TemplateParam;
            sendSmsRequest.OutId = param.OutId;
            sendSmsRequest.SmsUpExtendCode = param.SmsUpExtendCode;
            sendSmsRequest.PhoneNumbers = param.PhoneNumbers;
            try
            {
                // 复制代码运行请自行打印 API 的返回值
                var result = client.SendSmsWithOptions(sendSmsRequest, runtime);
                return new DosResult(1, result);
            }
            catch (TeaException error)
            {
                // 如有需要，请打印 error
                var errorResult = AlibabaCloud.TeaUtil.Common.AssertAsString(error.Message);
                return new DosResult(0, null, errorResult);
            }
            catch (Exception _error)
            {
                TeaException error = new TeaException(new Dictionary<string, object>
                {
                    { "message", _error.Message }
                });
                // 如有需要，请打印 error
                var errorResult = AlibabaCloud.TeaUtil.Common.AssertAsString(error.Message);
                return new DosResult(0, null, errorResult);
            }
        }
    }
}
