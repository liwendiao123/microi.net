using Jint;
using Microi.net;
using Microsoft.Data.Sqlite;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Xunit;

// 完整Managed正文 + 真Jint/真SQLite参数化SQL。身份/采集为明确注入夹具，不冒充远端鉴权/物理采集验收。
public sealed class FrameworkStatusManagedTests
{
    [Fact] public void BootstrapUsesExistingSocketContractAndDoesNotSampleOrWrite()
    {
        using var f = new Fixture(); var r = f.Run(new JObject { ["Action"] = "Bootstrap" });
        Assert.Equal(1, (int)r["Code"]); Assert.Equal("/api-engine-socket", (string)r["Data"]["Transport"]["HubPath"]); Assert.Equal(0, f.NodeReads); Assert.Equal(0, f.Writes);
    }
    [Fact] public void AdministratorCatalogDisclosesOnlyRegisteredNamesAndNeverExecutionKeys()
    {using var f=new Fixture();var r=f.Run(new JObject{["Action"]="Catalog"});Assert.Equal(1,(int)r["Code"]);Assert.Equal(3,((JArray)r["Data"]["Providers"]).Count);Assert.DoesNotContain("EngineKey",r.ToString());Assert.Equal(0,f.NodeReads);Assert.Equal(0,f.Writes);f.Admin=false;Assert.Equal(0,(int)f.Run(new JObject{["Action"]="Catalog"})["Code"]);}
    [Fact] public void SnapshotExercisesClrJObjectToNativeArrayBoundaryAndProjectsOnlyDeclaredMetrics()
    {
        using var f = new Fixture(); var r = f.Run(new JObject { ["Action"] = "Snapshot" }); Assert.True((int)r["Code"]==1,r+" Native: "+f.LastNativeError);
        var s = (JObject)r["Data"]["Snapshot"]; FrameworkStatusProtocol.ValidateSnapshot(s);
        // 默认声明内存字节量供圆环显示已用/总量；受限DTO仍不得返回宿主盘或GPU。
        Assert.Equal(new[] { "cpu.usedPercent", "memory.usedPercent", "memory.usedBytes" }, ((JArray)s["metrics"]).Select(metric => metric.Value<string>("id")).ToArray());
        var memoryBytes = ((JArray)s["metrics"]).Single(metric => metric.Value<string>("id") == "memory.usedBytes");
        if (memoryBytes["value"].Type == JTokenType.Null)
        {
            Assert.Equal("unavailable", memoryBytes.Value<string>("status"));
            Assert.Equal(JTokenType.Null, memoryBytes["observedAtUtc"].Type);
        }
        else
        {
            Assert.Equal("ok", memoryBytes.Value<string>("status"));
            Assert.True(memoryBytes.Value<double>("value") >= 0);
        }
        Assert.Contains(memoryBytes.Value<string>("sourceScope"), new[] { "service", "container" });
        Assert.Equal(0, f.Writes);
    }
    [Fact] public void SaveWritesOnlyOneOwnedFieldAndSecondExpectedVersionCannotReplay()
    {
        using var f = new Fixture(); var p = Save(ConfigDisabled(), 0, FrameworkStatusProtocol.ConfigurationHash("cfg",null)); var r = f.Run(p); Assert.Equal(1, (int)r["Code"]); Assert.Equal(1, f.Writes);
        Assert.Equal("preserved", f.Read("UnrelatedSetting")); Assert.Equal("original-event", f.Read("CustomHook"));
        var second = f.Run(p); Assert.Equal(0, (int)second["Code"]); Assert.Equal("StatusConfigConflict", (string)second["Data"]["Reason"]); Assert.Equal(1, f.Writes);
        Assert.Empty((JArray)JObject.Parse(f.Read("FrameworkStatusWidgets"))["config"]["widgets"]);
    }
    [Theory] [InlineData("GET")] [InlineData("")] [InlineData("PUT")]
    public void ConfigMutationRequiresActualPost(string method)
    {
        using var f = new Fixture { Method = method }; Assert.Equal(0, (int)f.Run(Save(ConfigDisabled(), 0, FrameworkStatusProtocol.ConfigurationHash("cfg",null)))["Code"]); Assert.Equal(0, f.Writes);
    }
    [Fact] public void OrdinaryIdentityCannotSaveEvenIfInputClaimsAdmin()
    {
        using var f = new Fixture { Admin = false }; var p = Save(ConfigDisabled(), 0, FrameworkStatusProtocol.ConfigurationHash("cfg",null)); p["Level"] = 9999;
        Assert.Equal(0, (int)f.Run(p)["Code"]); Assert.Equal(0, f.Writes);
    }
    [Theory] [InlineData("OwnerId")] [InlineData("Tenant")] [InlineData("ProviderApiEngine")] [InlineData("Url")] [InlineData("Sql")]
    public void UntrustedIdentityRoutingAndSqlAreNeverForwarded(string name)
    {
        using var f = new Fixture(); var p = new JObject { ["Action"] = "Snapshot", [name] = "untrusted" }; Assert.Equal(0, (int)f.Run(p)["Code"]); Assert.Equal(0, f.NodeReads); Assert.Equal(0, f.Writes);
    }
    [Fact] public void ExistingTenantLayoutAndExplicitEmptyWidgetsArePreserved()
    {
        using var f = new Fixture(); var c = ConfigDisabled(); f.SetConfig(new JObject { ["revision"] = 8, ["config"] = c }.ToString());
        var r = f.Run(new JObject { ["Action"] = "GetConfig" }); Assert.Equal(8, (int)r["Data"]["Revision"]); Assert.Empty((JArray)r["Data"]["Config"]["widgets"]); Assert.Equal(0, f.Writes);
        var s = f.Run(new JObject { ["Action"] = "Snapshot" }); Assert.True((bool)s["Data"]["Disabled"]); Assert.Equal(0, f.NodeReads);
    }
    [Fact] public void CustomerNonEmptyLayoutSurvivesFreshManagedEngineBootstrapWithoutReseedingDefaults()
    {
        using var f = new Fixture(); var custom = FrameworkStatusProtocol.DefaultConfig();
        custom["top"]["metricIds"] = new JArray("cpu.usedPercent");
        custom["sidebar"]["metricIds"] = new JArray("memory.usedPercent");
        custom["widgets"] = new JArray(new JObject { ["id"] = "customer-choice", ["providerId"] = "platform.node", ["metricIds"] = new JArray("cpu.usedPercent", "memory.usedPercent") });
        custom["sections"] = new JArray(new JObject { ["id"] = "customer-details", ["label"] = "租户自己的监控", ["metricIds"] = new JArray("cpu.usedPercent", "memory.usedPercent") });
        var raw = new JObject { ["revision"] = 11, ["config"] = custom }.ToString(); f.SetConfig(raw);
        foreach (var action in new[] { "Bootstrap", "GetConfig", "Bootstrap", "GetConfig" })
        {
            // 每次 Run 都新建真实 Jint 并执行当前完整 Managed 引擎；保留持久 SQLite 配置。
            var result = f.Run(new JObject { ["Action"] = action }); Assert.Equal(1, (int)result["Code"]);
            var response = action == "Bootstrap" ? result["Data"]["Config"] : result["Data"];
            Assert.Equal("tenant", (string)response["Source"]); Assert.Equal(11, (int)response["Revision"]);
            Assert.True(JToken.DeepEquals(custom, response["Config"])); Assert.Equal(raw, f.Read("FrameworkStatusWidgets"));
        }
        Assert.Equal(0, f.Writes); Assert.Equal(0, f.NodeReads);
    }
    [Fact] public void MalformedStoredConfigDoesNotBecomeDefaultOrCauseWrite()
    {
        using var f = new Fixture(); f.SetConfig("{"); Assert.Equal(0, (int)f.Run(new JObject { ["Action"] = "Bootstrap" })["Code"]); Assert.Equal("{", f.Read("FrameworkStatusWidgets")); Assert.Equal(0, f.Writes);
    }
    [Fact] public void ActualSqlCasRejectsAConcurrentChangedRowWithoutOverwritingIt()
    {
        using var f = new Fixture(); var other = new JObject { ["revision"] = 1, ["config"] = ConfigDisabled() }.ToString(); f.BeforeWrite = () => f.SetConfig(other);
        var r = f.Run(Save(FrameworkStatusProtocol.DefaultConfig(), 0, FrameworkStatusProtocol.ConfigurationHash("cfg",null))); Assert.Equal(0, (int)r["Code"]); Assert.Equal(other, f.Read("FrameworkStatusWidgets")); Assert.Equal(0, f.Writes);
    }
    [Fact] public void FailedOrPrivateExtensionCannotLeakPayloadThroughSnapshot()
    {
        using var f = new Fixture(); f.Extension = new JObject { ["Code"] = 1, ["Data"] = new JObject { ["Metrics"] = new JArray(new JObject { ["id"] = "ai.private", ["label"] = "业务", ["unit"] = "count", ["sourceScope"] = "service", ["password"] = "synthetic" }) } };
        f.Catalog = new JObject { ["Code"] = 1, ["Data"] = new JObject { ["Providers"] = new JArray(new JObject { ["Id"] = "tenant.ai", ["EngineKey"] = "tenant-status", ["Metrics"] = new JArray(new JObject { ["id"] = "ai.private", ["label"] = "业务", ["unit"] = "count", ["sourceScope"] = "service" }) }) } };
        var c = FrameworkStatusProtocol.DefaultConfig(); ((JArray)c["widgets"]).Add(new JObject { ["id"] = "ai", ["providerId"] = "tenant.ai", ["metricIds"] = new JArray("ai.private") });
        f.SetConfig(new JObject { ["revision"] = 1, ["config"] = c }.ToString()); var r = f.Run(new JObject { ["Action"] = "Snapshot" }); Assert.Equal(0, (int)r["Code"]); Assert.DoesNotContain("synthetic", r.ToString());
    }
    private static JObject ConfigDisabled() { var c = FrameworkStatusProtocol.DefaultConfig(); c["widgets"] = new JArray(); return c; }
    private static JObject Save(JObject c, int revision, string hash) => new JObject { ["Action"] = "SaveConfig", ["Key"] = FrameworkStatusProtocol.ConfigKey, ["ExpectedRevision"] = revision, ["ExpectedHash"] = hash, ["Config"] = c };
    [Fact] public void MultipleEnabledConfigurationsFollowTrustedSysConfigAndOldRowsHashCannotWriteNewRow()
    {using var f=new Fixture();f.AddConfiguration("other");var old=f.Run(new JObject{["Action"]="GetConfig"});Assert.Equal(1,(int)old["Code"]);var hash=(string)old["Data"]["Hash"];f.EffectiveConfigId="other";var current=f.Run(new JObject{["Action"]="GetConfig"});Assert.Equal(1,(int)current["Code"]);Assert.NotEqual(hash,(string)current["Data"]["Hash"]);Assert.Equal(0,(int)f.Run(Save(ConfigDisabled(),0,hash))["Code"]);Assert.Equal(0,f.Writes);}
    [Fact] public void MissingTrustedConfigIdAndUnboundRawHashCannotMutateAnyRow()
    {using var f=new Fixture();Assert.Equal(0,(int)f.Run(Save(ConfigDisabled(),0,FrameworkStatusProtocol.Hash("")))["Code"]);f.EffectiveConfigId="";Assert.Equal(0,(int)f.Run(new JObject{["Action"]="Snapshot"})["Code"]);Assert.Equal(0,f.Writes);}
    [Theory] [InlineData(93, true)] [InlineData(111, true)] [InlineData(128, true)] [InlineData(129, false)]
    public void BoundedCatalogCanRegisterHardwareAlongsideTenantBusinessMetrics(int total, bool valid)
    {
        using var f = new Fixture();
        var builtinCount = FrameworkStatusNodeProvider.RegisteredMetrics.Concat(FrameworkStatusTaskQuery.Metrics).Concat(new[] { "comfy.running", "comfy.pending" }).Count();
        var providers = new JArray();
        for (var offset = 0; offset < total - builtinCount; offset += 24)
        {
            var descriptors = new JArray(Enumerable.Range(offset, Math.Min(24, total - builtinCount - offset)).Select(i =>
                new JObject { ["id"] = "tenant.metric." + i, ["label"] = "租户指标", ["unit"] = "count", ["sourceScope"] = "service" }));
            providers.Add(new JObject { ["Id"] = "tenant.provider." + offset, ["EngineKey"] = "tenant-status-" + offset, ["Metrics"] = descriptors });
        }
        f.Catalog = new JObject { ["Code"] = 1, ["Data"] = new JObject { ["Providers"] = providers } };
        var result = f.Run(new JObject { ["Action"] = "Bootstrap" });
        Assert.Equal(valid ? 1 : 0, (int)result["Code"]);
        if (!valid) Assert.Equal("StatusProviderRegistryInvalid", (string)result["Data"]["Reason"]);
        Assert.Equal(0, f.NodeReads); Assert.Equal(0, f.Writes);
    }

    private sealed class Fixture : IDisposable
    {
        private readonly SqliteConnection db = new SqliteConnection("Data Source=:memory:");
        public bool Admin = true; public string Method = "POST",EffectiveConfigId="cfg"; public int NodeReads, Writes; public Action BeforeWrite; public string LastNativeError;
        public JObject Catalog = new JObject { ["Code"] = 1, ["Data"] = new JObject { ["Providers"] = new JArray() } };
        public JObject Extension = new JObject { ["Code"] = 0 };
        public Fixture() { db.Open(); using var cmd = db.CreateCommand(); cmd.CommandText = "CREATE TABLE sys_config(Id TEXT PRIMARY KEY,IsEnable INTEGER,IsDeleted INTEGER,FrameworkStatusWidgets TEXT,UnrelatedSetting TEXT,CustomHook TEXT); INSERT INTO sys_config VALUES('cfg',1,0,NULL,'preserved','original-event');"; cmd.ExecuteNonQuery(); }
        public string Read(string column) { Assert.Contains(column, new[] { "FrameworkStatusWidgets", "UnrelatedSetting", "CustomHook" }); using var cmd = db.CreateCommand(); cmd.CommandText = "SELECT " + column + " FROM sys_config WHERE Id='cfg'"; var result = cmd.ExecuteScalar(); return result is DBNull ? null : result?.ToString(); }
        public void SetConfig(string raw) { using var cmd = db.CreateCommand(); cmd.CommandText = "UPDATE sys_config SET FrameworkStatusWidgets=@value WHERE Id='cfg'"; cmd.Parameters.AddWithValue("@value", (object)raw ?? DBNull.Value); cmd.ExecuteNonQuery(); }
        public JObject Run(JObject request)
        {
            using var engine = new Engine(options => options.TimeoutInterval(TimeSpan.FromSeconds(2)));
            engine.SetValue("__native", new Func<object, JObject>(Native)); engine.SetValue("__select", new Func<string,string,string>(Select)); engine.SetValue("__write", new Func<string,string,int>(Write));
            engine.SetValue("__request", request.ToString()); engine.SetValue("__method", Method); engine.SetValue("__catalog", Catalog.ToString()); engine.SetValue("__extension", Extension.ToString());engine.SetValue("__configId",EffectiveConfigId);
            engine.Execute("var V8={Param:JSON.parse(__request),SysConfig:{Id:__configId},CurrentUser:{Id:'owner'},HttpContext:{Request:{Method:__method}},Method:{ManageFrameworkStatus:function(p){return __native(p);}},ApiEngine:{Run:function(k){return JSON.parse(k==='platform-framework-status-custom-hook'?__catalog:__extension);}}};function builder(sql){return {args:{},AddInParameter:function(k,v){this.args[k]=v;return this;},ToArray:function(){return JSON.parse(__select(sql,JSON.stringify(this.args)));},First:function(){return this.ToArray()[0]||null;},ExecuteNonQuery:function(){return __write(sql,JSON.stringify(this.args));}};}V8.Db={FromSql:builder};V8.DbTrans={FromSql:builder};");
            var source = FrameworkStatusSourceFixture.Read("platform-framework-status.js");
            return FrameworkStatusProtocol.ParseObject(engine.Evaluate("JSON.stringify((function(){"+source+"\n})())").AsString());
        }
        private JObject Native(object input)
        {
            var p = Dos.Common.JsonHelper.ToJObject(input); try
            {
                object data; switch ((string)p["Action"])
                {
                    case "Actor": data = new { OwnerId="owner",Tenant="fixture",Administrator=Admin }; break;
                    case "Catalog": data = new { ProviderIds=new[]{"platform.node","platform.native","platform.comfy"},MetricIds=FrameworkStatusNodeProvider.RegisteredMetrics.Concat(FrameworkStatusTaskQuery.Metrics).Concat(new[]{"comfy.running","comfy.pending"}).ToArray() };break;
                    case "ReadEnvelope": data = FrameworkStatusProtocol.ReadEnvelope(p["Raw"].Type==JTokenType.Null?null:(string)p["Raw"],p["ProviderIds"].Values<string>().ToArray(),p["MetricIds"].Values<string>().ToArray()); break;
                    case "ValidateConfig": if(!Admin)return new JObject{["Code"]=0}; var c=FrameworkStatusProtocol.ValidateConfig((JObject)p["Config"],p["ProviderIds"].Values<string>().ToArray(),p["MetricIds"].Values<string>().ToArray());data=new {Config=c,CanonicalJson=FrameworkStatusProtocol.Canonical(c)};break;
                    case "Hash": data=FrameworkStatusProtocol.Hash((string)p["Value"]);break;
                    case "ConfigHash":data=FrameworkStatusProtocol.ConfigurationHash((string)p["RecordId"],p["Raw"].Type==JTokenType.Null?null:(string)p["Raw"]);break;
                    case "Node": NodeReads++; data=FrameworkStatusNodeProvider.Instance.ReadAsync(false,CancellationToken.None).GetAwaiter().GetResult();break;
                    case "ValidateSnapshot":data=FrameworkStatusProtocol.ValidateSnapshot((JObject)p["Snapshot"]);break;
                    default:throw new InvalidOperationException();
                }
                return new JObject{["Code"]=1,["Data"]=JToken.FromObject(data)};
            }catch(Exception e){LastNativeError=e.Message;return new JObject{["Code"]=0};}
        }
        private SqliteCommand Command(string sql,string args)
        {
            Assert.True(sql.StartsWith("SELECT ",StringComparison.Ordinal)||sql.StartsWith("UPDATE sys_config SET FrameworkStatusWidgets=@next ",StringComparison.Ordinal));
            var cmd=db.CreateCommand();cmd.CommandText=sql;foreach(var p in JObject.Parse(args).Properties())cmd.Parameters.AddWithValue(p.Name,p.Value.Type==JTokenType.Null?DBNull.Value:p.Value.ToObject<object>());return cmd;
        }
        private string Select(string sql,string args){using var cmd=Command(sql,args);using var r=cmd.ExecuteReader();var rows=new JArray();while(r.Read()){var row=new JObject();for(var i=0;i<r.FieldCount;i++)row[r.GetName(i)]=r.IsDBNull(i)?JValue.CreateNull():JToken.FromObject(r.GetValue(i));rows.Add(row);}return rows.ToString(Formatting.None);}
        private int Write(string sql,string args){BeforeWrite?.Invoke();BeforeWrite=null;using var cmd=Command(sql,args);var n=cmd.ExecuteNonQuery();Writes+=n;return n;}
        public void AddConfiguration(string id){using var cmd=db.CreateCommand();cmd.CommandText="INSERT INTO sys_config VALUES(@id,1,0,NULL,'preserved','original-event')";cmd.Parameters.AddWithValue("id",id);cmd.ExecuteNonQuery();}
        public void Dispose()=>db.Dispose();
    }
}
