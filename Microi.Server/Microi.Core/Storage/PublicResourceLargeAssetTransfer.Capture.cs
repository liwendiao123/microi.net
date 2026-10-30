using System;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    internal static partial class PublicResourceLargeAssetTransfer
    {
        private const string CaptureContract = "PublicResourcePinnedByteCapture/1";

        // 普通公开对象没有已提交应用的权威 SHA。只允许原生 pinned-source 读取
        // 生成摘要；不得让可编辑 V8/调用方提供摘要，也不削弱旧 Advance 的预知 SHA 门禁。
        private static string CaptureScope(PublicSourceObjectDescriptor d, string config, string run) =>
            PublicResourceOffloadProtocol.Digest(string.Join("\n", CaptureContract, d.StorageBindingHash,
                d.SourceVersion, d.ObjectKey, d.Size.ToString(System.Globalization.CultureInfo.InvariantCulture), d.ContentType, config, run));

        private static JObject CaptureDescriptor(PublicSourceObjectDescriptor d) => new JObject
        { ["ObjectKey"] = d.ObjectKey, ["StorageBindingHash"] = d.StorageBindingHash, ["SourceVersion"] = d.SourceVersion,
            ["ETag"] = d.ETag, ["Size"] = d.Size, ["ContentType"] = d.ContentType, ["PublicReadVerified"] = d.PublicReadVerified };

        private static string ValidatedStagingPrefix(JObject progress, string config)
        {
            var scope = progress.Value<string>("ScopeHash");
            if (progress["NativeCaptureDescriptor"] is JObject raw)
            {
                var d = raw.ToObject<PublicSourceObjectDescriptor>();
                GenericPublicResourcePlanner.ObjectKey(d?.ObjectKey);
                Need(d.PublicReadVerified && d.Size > 0 && d.Size <= 2L * 1024 * 1024 * 1024
                    && PublicResourceOffloadProtocol.Hash(d.StorageBindingHash)
                    && System.Text.RegularExpressions.Regex.IsMatch(progress.Value<string>("RunId") ?? "", @"\A[a-f0-9]{32}\z"), "LargeCaptureScopeInvalid");
                var captureScope = CaptureScope(d, config, progress.Value<string>("RunId"));
                Need(progress.Value<string>("CaptureScopeHash") == captureScope, "LargeCaptureScopeInvalid");
                if (progress.Value<string>("Contract") == CaptureContract) Need(scope == captureScope, "LargeCaptureScopeInvalid");
                else Need(scope == Scope(d, progress.Value<string>("ExpectedSha256"), progress.Value<string>("TargetKey"), config,
                    progress.Value<string>("RunId")), "LargeCaptureScopeInvalid");
                scope = captureScope;
            }
            else Need(progress.Value<string>("Contract") != CaptureContract, "LargeCaptureScopeInvalid");
            return "_microi-hotspot/staging/large/v1/" + scope + "/";
        }

        internal static Task<JObject> CaptureAsync(OsClientSecret sourceClient, OsClientSecret targetClient,
            PublicSourceObjectDescriptor d, string config, string run, JObject progress, IMicroiLockLease lease,
            Func<JObject, Task> save, CancellationToken token) => CaptureCoreAsync(sourceClient, targetClient, d, config, run,
                progress, lease, save, token, MicroiEngine.GetService<IPublicSourceObjectStore>(), MicroiEngine.HDFSFactory(HDFSType.MinIO));

        internal static async Task<JObject> CaptureCoreAsync(OsClientSecret sourceClient, OsClientSecret targetClient,
            PublicSourceObjectDescriptor d, string config, string run, JObject progress, IMicroiLockLease lease,
            Func<JObject, Task> save, CancellationToken caller, IPublicSourceObjectStore source, IMicroiHDFS target)
        {
            GenericPublicResourcePlanner.ObjectKey(d?.ObjectKey);
            Need(source != null && target != null && lease != null && save != null && d.PublicReadVerified
                && d.Size > 0 && d.Size <= 2L * 1024 * 1024 * 1024 && PublicResourceOffloadProtocol.Hash(config)
                && PublicResourceOffloadProtocol.Hash(d.StorageBindingHash) && !string.IsNullOrWhiteSpace(d.SourceVersion)
                && System.Text.RegularExpressions.Regex.IsMatch(run ?? "", @"\A[a-f0-9]{32}\z"), "LargeCaptureAuthorityRequired");
            using var lifetime = new PublicResourceLeaseCancellation(lease, caller);
            using var step = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
            step.CancelAfter(TimeSpan.FromSeconds(120)); var token = step.Token;
            async Task Persist() { token.ThrowIfCancellationRequested(); await lease.EnsureHeldAsync().ConfigureAwait(false); await save(progress).ConfigureAwait(false); }
            await lease.EnsureHeldAsync().ConfigureAwait(false);
            var current = await source.DescribePublicObjectAsync(sourceClient, d.ObjectKey, token).ConfigureAwait(false);
            Need(current.PublicReadVerified && current.StorageBindingHash == d.StorageBindingHash && current.SourceVersion == d.SourceVersion
                && current.ObjectKey == d.ObjectKey && current.Size == d.Size, "LargeTransferSourceChanged");
            var scope = CaptureScope(d, config, run);
            if (progress == null)
            {
                progress = new JObject { ["Contract"] = CaptureContract, ["ScopeHash"] = scope, ["CaptureScopeHash"] = scope,
                    ["TargetConfigHash"] = config, ["RunId"] = run, ["Size"] = d.Size, ["NativeCaptureDescriptor"] = CaptureDescriptor(d),
                    ["StagingPrefix"] = "_microi-hotspot/staging/large/v1/" + scope + "/", ["Chunks"] = new JArray(), ["Phase"] = "Stage" };
                await Persist().ConfigureAwait(false);
            }
            Need(progress.Value<string>("Contract") == CaptureContract && progress.Value<string>("ScopeHash") == scope
                && progress.Value<string>("TargetConfigHash") == config && progress.Value<string>("RunId") == run
                && progress.Value<string>("StagingPrefix") == ValidatedStagingPrefix(progress, config)
                && progress.Value<bool?>("Abandoned") != true, "LargeCaptureResumeIdentityMismatch");
            if (progress.Value<bool?>("Complete") == true) { RequireCapture(d, config, run, progress); return progress; }
            await StageOneAsync(sourceClient, targetClient, d, null, progress, lease, Persist, token, source, target, true).ConfigureAwait(false);
            return progress;
        }

        // 两种来源资格共用同一 unknown-PUT 对账和 SHA 推进实现，每步至多一块。
        private static async Task StageOneAsync(OsClientSecret sourceClient,OsClientSecret targetClient,
            PublicSourceObjectDescriptor d,string expected,JObject progress,IMicroiLockLease lease,Func<Task> Persist,
            CancellationToken token,IPublicSourceObjectStore source,IMicroiHDFS target,bool captureOnly)
        {
                var chunks=(JArray)progress["Chunks"];var index=chunks.Count;var offset=(long)index*ChunkBytes;var combined=new PublicResourceResumableSha256(progress["AssemblyShaState"] as JObject);
                Need(combined.Bytes==Math.Min(offset,d.Size),"LargeTransferShaOffsetMismatch");
                void FinishStaging(){var actual=combined.Finish();if(!captureOnly)Need(actual==expected,"LargeTransferSourceShaMismatch");else{progress["CapturedSha256"]=actual;progress["Complete"]=true;}progress["Phase"]=captureOnly?"CaptureComplete":"BeginMultipart";}
                if(offset>=d.Size){Need(offset==d.Size||offset-ChunkBytes<d.Size,"LargeTransferChunkCountInvalid");FinishStaging();await Persist().ConfigureAwait(false);return;}
                var length=Math.Min(ChunkBytes,d.Size-offset);var range=new PublicResourceChunkRange{Index=index,Offset=offset,Length=length,PrivateStagingKey=progress.Value<string>("StagingPrefix")+index.ToString("D6")};byte[] verified=null;
                async Task<DosResult> Read(Stream output){using var memory=new MemoryStream((int)length);using var bound=new PublicResourceBoundedWriteStream(memory,length);var result=await target.CopyObjectToStream(new HDFSParam{ClientModel=targetClient,Limit=true,FileFullPath=range.PrivateStagingKey,FileStream=bound,CancellationToken=token,TimeoutSeconds=120}).ConfigureAwait(false);if(result.Code==1){verified=memory.ToArray();await output.WriteAsync(verified,0,verified.Length,token).ConfigureAwait(false);}return result;}
                async Task<DosResult> Write(Stream bytes){token.ThrowIfCancellationRequested();await lease.EnsureHeldAsync().ConfigureAwait(false);return await target.PutObject(new HDFSParam{ClientModel=targetClient,Limit=true,FileFullPath=range.PrivateStagingKey,FileStream=bytes,ContentLength=length,CancellationToken=token,TimeoutSeconds=120}).ConfigureAwait(false);}
                var receipt=await PublicResourceChunkTransfer.EnsureAsync(range,progress["PendingChunk"] as JObject,Read,Write,
                    ()=>source.OpenPinnedPublicObjectAsync(sourceClient,d,token,offset,length),async p=>{progress["PendingChunk"]=p;await Persist().ConfigureAwait(false);},token).ConfigureAwait(false);
                Need(verified!=null&&verified.LongLength==length&&Hash(verified)==receipt.Value<string>("Sha256"),"LargeTransferChunkReadbackMismatch");
                combined.Append(verified,verified.Length);chunks.Add(receipt);progress["AssemblyShaState"]=combined.Save();progress["StagedBytes"]=combined.Bytes;progress["PendingChunk"]=null;
                if(combined.Bytes==d.Size){FinishStaging();}
                await Persist().ConfigureAwait(false);return;
        }

        internal static void RequireCapture(PublicSourceObjectDescriptor d, string config, string run, JObject capture)
        {
            Need(d != null && d.PublicReadVerified && d.Size > 0 && d.Size <= 2L * 1024 * 1024 * 1024, "LargeCaptureAuthorityRequired");
            Need(capture?.Value<string>("Contract") == CaptureContract && capture.Value<string>("ScopeHash") == CaptureScope(d, config, run)
                && capture.Value<string>("TargetConfigHash") == config && capture.Value<string>("RunId") == run
                && capture.Value<bool?>("Complete") == true && capture.Value<bool?>("Abandoned") != true
                && capture.Value<long>("StagedBytes") == d.Size && capture.Value<string>("StagingPrefix") == ValidatedStagingPrefix(capture, config), "LargeCaptureIncomplete");
            var hash = new PublicResourceResumableSha256(capture["AssemblyShaState"] as JObject);
            Need(hash.Bytes == d.Size && hash.Finish() == capture.Value<string>("CapturedSha256"), "LargeCaptureHashMismatch");
            var chunks = capture["Chunks"] as JArray;
            Need(chunks != null && chunks.Count == (d.Size + ChunkBytes - 1) / ChunkBytes && chunks.Count <= 256, "LargeCaptureChunkSequenceInvalid");
            for (var index = 0; index < chunks.Count; index++)
            {
                var c = chunks[index]; var offset = (long)index * ChunkBytes;
                Need(c.Value<int>("Index") == index && c.Value<long>("Offset") == offset && c.Value<long>("Length") == Math.Min(ChunkBytes, d.Size - offset)
                    && c.Value<string>("TargetKey") == capture.Value<string>("StagingPrefix") + index.ToString("D6")
                    && PublicResourceOffloadProtocol.Hash(c.Value<string>("Sha256")), "LargeCaptureChunkSequenceInvalid");
            }
        }

        // 来源身份和父级 HMAC/CAS 已经验证的 capture 直接移交共享 multipart 流程。
        // 此移交保留同一私有分块，不为得到摘要再从 OSS 读取第二遍。
        internal static Task<JObject> AdvanceCapturedAsync(OsClientSecret sourceClient, OsClientSecret targetClient,
            PublicSourceObjectDescriptor d, string targetKey, string config, string run, JObject capture, JObject progress,
            IMicroiLockLease lease, Func<JObject, Task> save, CancellationToken token)
        {
            var target = MicroiEngine.HDFSFactory(HDFSType.MinIO);
            return AdvanceCapturedCoreAsync(sourceClient, targetClient, d, targetKey, config, run, capture, progress,
                lease, save, token, MicroiEngine.GetService<IPublicSourceObjectStore>(), target, target as IPublicResourceMultipartStore);
        }

        internal static async Task<JObject> AdvanceCapturedCoreAsync(OsClientSecret sourceClient, OsClientSecret targetClient,
            PublicSourceObjectDescriptor d, string targetKey, string config, string run, JObject capture, JObject progress,
            IMicroiLockLease lease, Func<JObject, Task> save, CancellationToken token,
            IPublicSourceObjectStore source, IMicroiHDFS target, IPublicResourceMultipartStore multipart)
        {
            RequireCapture(d, config, run, capture);
            RequireTargetScope(targetKey, run);
            Need(source != null && target != null && multipart != null && lease != null && save != null, "LargeTransferCapabilityMissing");
            var expected = capture.Value<string>("CapturedSha256");
            if (progress == null)
            {
                progress = new JObject { ["Contract"] = "PublicResourceLargeAssetTransfer/1", ["ScopeHash"] = Scope(d, expected, targetKey, config, run),
                    ["CaptureScopeHash"] = capture["CaptureScopeHash"], ["NativeCaptureDescriptor"] = CaptureDescriptor(d),
                    ["TargetKey"] = targetKey, ["TargetConfigHash"] = config, ["RunId"] = run, ["ExpectedSha256"] = expected, ["Size"] = d.Size,
                    ["Phase"] = "InspectTarget", ["Chunks"] = capture["Chunks"].DeepClone(), ["Parts"] = new JArray(),
                    ["StagingPrefix"] = capture["StagingPrefix"], ["AssemblyShaState"] = capture["AssemblyShaState"].DeepClone(), ["StagedBytes"] = d.Size };
                token.ThrowIfCancellationRequested(); await lease.EnsureHeldAsync().ConfigureAwait(false); await save(progress).ConfigureAwait(false);
            }
            return await AdvanceCoreAsync(sourceClient, targetClient, d, expected, targetKey, config, run, progress, lease, save, token,
                source, target, multipart).ConfigureAwait(false);
        }
    }
}
