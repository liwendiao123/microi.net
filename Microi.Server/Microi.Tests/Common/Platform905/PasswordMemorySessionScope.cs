using System.Collections.Concurrent;
using System.Reflection;
using Dos.Common;
using Microi.net;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.AspNetCore.Http;
using Newtonsoft.Json;
using StackExchange.Redis;
namespace Microi.Tests.Common;

// 只替换 Redis/会话锁的测试端口；实际 Core 方法、ORM SQL、事务与哈希算法均执行，不连客户或本地共享 Redis。
internal sealed class PasswordMemorySessionScope : IDisposable
{
    private readonly FieldInfo field=typeof(MicroiEngine).GetField("_serviceProvider",BindingFlags.Static|BindingFlags.NonPublic)!;
    private readonly object? previous;private readonly ServiceProvider services;
    private readonly IHttpContextAccessor? previousHttp;
    internal IDatabase Database { get; }=DispatchProxy.Create<IDatabase,RedisProxy>();
    internal IMicroiCache Cache { get; }=DispatchProxy.Create<IMicroiCache,CacheProxy>();
    internal CacheProxy CacheState=>(CacheProxy)Cache;
    internal RedisProxy RedisState=>(RedisProxy)Database;
    internal PasswordMemorySessionScope(IFormEngine? formEngine=null, IMongoDB? mongo=null,
        Action<IServiceCollection>? configure=null)
    {
        CacheState.Database=Database;previous=field.GetValue(null);
        previousHttp=(IHttpContextAccessor?)typeof(DiyHttpContext).GetField("_httpContextAccessor",BindingFlags.Static|BindingFlags.NonPublic)!.GetValue(null);
        DiyHttpContext.Configure(new HttpContextAccessor{HttpContext=new DefaultHttpContext()});
        var registrations=new ServiceCollection().AddSingleton<IMicroiCacheTenant>(new TenantCache(Cache))
            .AddSingleton<IMicroiLock>(new SessionLock());
        if(formEngine!=null)registrations.AddSingleton<IFormEngine>(formEngine);
        if(mongo!=null)registrations.AddSingleton<IMongoDB>(mongo);
        configure?.Invoke(registrations);
        services=registrations.BuildServiceProvider();field.SetValue(null,services);
    }
    public void Dispose(){field.SetValue(null,previous);DiyHttpContext.Configure(previousHttp!);services.Dispose();}
    private sealed class TenantCache(IMicroiCache cache):IMicroiCacheTenant
    {public IMicroiCache Cache(string tenant)=>cache;public IMicroiCache Default()=>cache;}
    private sealed class SessionLock:IMicroiLock
    {
        private readonly ConcurrentDictionary<string,SemaphoreSlim> gates=new();
        public async Task<DosResult> ActionLockAsync(MicroiLockParam p,Func<Task> action)
        {var gate=gates.GetOrAdd(p.OsClient+":"+p.Key,_=>new(1,1));await gate.WaitAsync();try{await action();return new DosResult(1);}finally{gate.Release();}}
        public Task<DosResult> ActionLockAsync(MicroiLockParam p,Func<IMicroiLockLease,Task> action)=>throw new NotSupportedException();
    }
    public class RedisProxy:DispatchProxy
    {
        internal ConcurrentDictionary<string,string> Values=new();
        protected override object? Invoke(MethodInfo? method,object?[]? a)
        {
            var key=a is {Length:>0}?a[0]?.ToString()??"":"";
            switch(method!.Name)
            {
                case "StringSet":return Values.TryAdd(key,a![1]!.ToString()!);
                case "StringGet":return (RedisValue)(Values.TryGetValue(key,out var text)?text:null);
                case "StringGetDelete":return (RedisValue)(Values.TryRemove(key,out var removed)?removed:null);
                default:throw new NotSupportedException(method.Name);
            }
        }
    }
    public class CacheProxy:DispatchProxy
    {
        internal IDatabase Database=null!;internal ConcurrentDictionary<string,string> Values=new();internal int Writes;
        protected override object? Invoke(MethodInfo? method,object?[]? args)
        {
            switch(method!.Name)
            {
                case "GetIDatabase":return Database;
                case "GetAsync" when method.IsGenericMethod:return GetType().GetMethod(nameof(Read))!.MakeGenericMethod(method.GetGenericArguments()).Invoke(this,[args![0]]);
                case "SetAsync":Values[(string)args![0]!]=JsonConvert.SerializeObject(args[1]);Writes++;return Task.FromResult(true);
                case "RemoveAsync":return Task.FromResult(Values.TryRemove((string)args![0]!,out _));
                case "HashGet":return null;
                case "HashDelete":return true;
                default:throw new NotSupportedException(method.Name);
            }
        }
        public Task<T?> Read<T>(string key)=>Task.FromResult(Values.TryGetValue(key,out var json)?JsonConvert.DeserializeObject<T>(json):default);
    }
}
