using System;
using System.Linq;
using Newtonsoft.Json.Linq;
namespace Microi.net
{
    /// <summary>常规表单不能绕过专用布局CAS；未改的只读值被移除，避免并发覆盖新布局。</summary>
    public static class FrameworkStatusConfigurationPolicy
    {
        public static bool TargetsOwnedField(string table,JObject form)=>string.Equals(table,"sys_config",StringComparison.OrdinalIgnoreCase)
            &&form!=null&&form.Properties().Any(x=>string.Equals(x.Name,FrameworkStatusProtocol.FieldName,StringComparison.OrdinalIgnoreCase));
        public static bool PreserveUnchanged(string operation,JObject form,bool existingRow,JToken actualStoredValue)
        {
            if(form==null)return false;
            var fields=form.Properties().Where(x=>string.Equals(x.Name,FrameworkStatusProtocol.FieldName,StringComparison.OrdinalIgnoreCase)).ToArray();
            if(fields.Length!=1||fields[0].Name!=FrameworkStatusProtocol.FieldName)return false;
            var value=fields[0].Value;if(value.Type!=JTokenType.Null&&value.Type!=JTokenType.String)return false;
            if(operation=="Add")
            {
                if(existingRow||value.Type!=JTokenType.Null&&(value.Type!=JTokenType.String||value.ToString()!=""))return false;
            }
            else if(operation=="Edit")
            {
                // 隐藏Textarea可能把NULL模型化为空串；只忽略这份空回传，绝不写成空串。
                var emptyNullEcho=actualStoredValue?.Type==JTokenType.Null&&value.Type==JTokenType.String&&value.ToString()=="";
                if(!existingRow||actualStoredValue==null||!JToken.DeepEquals(value,actualStoredValue)&&!emptyNullEcho)return false;
            }
            else return false; // ByWhere无法证明每行原值；导入逐行也必须经过Add/Edit的真实校验。
            fields[0].Remove();return true;
        }
    }
}
