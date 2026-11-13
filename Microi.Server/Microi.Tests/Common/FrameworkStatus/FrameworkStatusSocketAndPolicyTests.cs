using Jint;
using Microi.net;
using Newtonsoft.Json.Linq;
using Xunit;

public sealed class FrameworkStatusSocketAndPolicyTests
{
    private static string LiveSource=>FrameworkStatusSourceFixture.Read("platform-framework-status-live.js");
    private static JObject Live(string socket,string message="null",string user="{Id:'owner'}",int proof=1)
    {
        // 与真实 RunSocketAsync 一致：连接元数据和业务 Message 同级，不能用嵌套伪信封掩盖传输接缝错误。
        using var e=new Engine();e.Execute("var calls=0;var V8={Param:{Socket:"+socket+",RequestId:'request',Message:"+message+"},CurrentUser:"+user+",Method:{RequireApiEngineSocketContext:function(){return {Code:"+proof+"};}},ApiEngine:{Run:function(key,p){calls++;return {Code:1,Data:{Key:key,Action:p.Action,Snapshot:{transport:'http'}}};}}};");
        return FrameworkStatusProtocol.ParseObject(e.Evaluate("JSON.stringify({result:(function(){"+LiveSource+"\n})(),calls:calls})").AsString());
    }
    [Fact] public void ExistingSocketProofIsRequiredBeforeAnyProviderInvocation(){var r=Live("{Event:'Message'}","{Action:'Snapshot'}",proof:0);Assert.Equal(0,(int)r["result"]["Code"]);Assert.Equal(0,(int)r["calls"]);}
    [Fact] public void MissingIdentityCannotReuseAnotherConnectionsTransport(){var r=Live("{Event:'Message'}","{Action:'Snapshot'}",user:"{}");Assert.Equal(1001,(int)r["result"]["Code"]);Assert.Equal(0,(int)r["calls"]);}
    [Fact] public void ConnectedBootstrapsAndMessageSnapshotsThroughTheOneManagedEngine(){var c=Live("{Event:'Connected'}");Assert.Equal("Bootstrap",(string)c["result"]["Data"]["Action"]);var r=Live("{ConnectionId:'connection',Event:'Message',ClientKey:'browser'}","{Action:'Snapshot'}");Assert.Equal("platform-framework-status",(string)r["result"]["Data"]["Key"]);Assert.Equal("ws",(string)r["result"]["Data"]["Snapshot"]["transport"]);Assert.Equal(1,(int)r["calls"]);}
    [Theory] [InlineData("{Action:'SaveConfig'}")] [InlineData("{Action:'Snapshot',OwnerId:'another'}")] [InlineData("{Action:'Snapshot',Sql:'select'}")]
    public void SocketCannotBecomeAConfigurationWriteOrOtherOwnerRoute(string message){var r=Live("{Event:'Message'}",message);Assert.Equal(0,(int)r["result"]["Code"]);Assert.Equal(0,(int)r["calls"]);}
    [Fact] public void NestedSocketMessageCannotReplaceTheHostMessage(){var r=Live("{Event:'Message',Message:{Action:'Snapshot'}}");Assert.Equal(0,(int)r["result"]["Code"]);Assert.Equal(0,(int)r["calls"]);}
    [Fact] public void DisconnectDoesNotSampleOrWrite(){var r=Live("{Event:'Disconnected'}");Assert.Equal(1,(int)r["result"]["Code"]);Assert.Equal(0,(int)r["calls"]);}
    [Fact] public void GenericReadonlyValueIsRemovedSoAConcurrentCasCannotBeOverwritten()
    {
        using var db=new Microsoft.Data.Sqlite.SqliteConnection("Data Source=:memory:");db.Open();using(var setup=db.CreateCommand()){setup.CommandText="CREATE TABLE sys_config(Id TEXT,FrameworkStatusWidgets TEXT,Other TEXT);INSERT INTO sys_config VALUES('cfg','old','before');";setup.ExecuteNonQuery();}
        var form=new JObject{["FrameworkStatusWidgets"]="old",["Other"]="changed"};Assert.True(FrameworkStatusConfigurationPolicy.PreserveUnchanged("Edit",form,true,new JValue("old")));Assert.Null(form.Property("FrameworkStatusWidgets"));
        using(var other=db.CreateCommand()){other.CommandText="UPDATE sys_config SET FrameworkStatusWidgets='concurrent-new'";other.ExecuteNonQuery();}
        using(var ordinary=db.CreateCommand()){ordinary.CommandText="UPDATE sys_config SET Other=@other WHERE Id='cfg'";ordinary.Parameters.AddWithValue("other",(string)form["Other"]);Assert.Equal(1,ordinary.ExecuteNonQuery());}
        using var read=db.CreateCommand();read.CommandText="SELECT FrameworkStatusWidgets FROM sys_config";Assert.Equal("concurrent-new",read.ExecuteScalar());
    }
    [Theory] [InlineData("Edit","{\"FrameworkStatusWidgets\":\"changed\"}",true)] [InlineData("EditByWhere","{\"FrameworkStatusWidgets\":\"old\"}",true)] [InlineData("Add","{\"FrameworkStatusWidgets\":\"old\"}",false)] [InlineData("Edit","{\"frameworkstatuswidgets\":\"old\"}",true)] [InlineData("Edit","{\"FrameworkStatusWidgets\":\"old\",\"FRAMEWORKSTATUSWIDGETS\":\"old\"}",true)]
    public void GenericChangedAliasDuplicateAndByWhereWritesRemainDenied(string operation,string raw,bool exists)
    {var form=JObject.Parse(raw);var before=form.ToString();Assert.False(FrameworkStatusConfigurationPolicy.PreserveUnchanged(operation,form,exists,new JValue("old")));Assert.Equal(before,form.ToString());}
    [Fact] public void GenericAddCanOmitNullAndBusinessTablesSameNamedColumnIsNotProtected()
    {var form=new JObject{["FrameworkStatusWidgets"]=JValue.CreateNull(),["Other"]=1};Assert.False(FrameworkStatusConfigurationPolicy.TargetsOwnedField("business_table",form));Assert.True(FrameworkStatusConfigurationPolicy.TargetsOwnedField("SYS_CONFIG",form));Assert.True(FrameworkStatusConfigurationPolicy.PreserveUnchanged("Add",form,false,null));Assert.Null(form.Property("FrameworkStatusWidgets"));Assert.Equal(1,(int)form["Other"]);}
    [Fact] public void HiddenTextareaEmptyEchoForNullIsStrippedButCannotEraseAnExistingLayout()
    {var form=new JObject{["FrameworkStatusWidgets"]="",["Other"]="kept"};Assert.True(FrameworkStatusConfigurationPolicy.PreserveUnchanged("Edit",form,true,JValue.CreateNull()));Assert.Null(form.Property("FrameworkStatusWidgets"));var clear=new JObject{["FrameworkStatusWidgets"]=""};Assert.False(FrameworkStatusConfigurationPolicy.PreserveUnchanged("Edit",clear,true,new JValue("nonempty-layout")));var add=new JObject{["FrameworkStatusWidgets"]=""};Assert.True(FrameworkStatusConfigurationPolicy.PreserveUnchanged("Add",add,false,null));Assert.Null(add.Property("FrameworkStatusWidgets"));}
}
