using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Newtonsoft.Json.Linq;
namespace Microi.net
{
    // Native authority callers own the signed progress/CAS, source selection and publication.
    // One call performs one bounded transfer/control step; it never grants public access or Ready.
    internal static partial class PublicResourceLargeAssetTransfer
    {
        internal const int ChunkBytes=8*1024*1024;
        private static void Need(bool okay,string code){if(!okay)throw new InvalidOperationException(code);}
        private static string Hash(byte[] b){using var h=SHA256.Create();return PublicResourceOffloadProtocol.Hex(h.ComputeHash(b));}
        private static string Scope(PublicSourceObjectDescriptor d,string expected,string target,string config,string run)=>
            PublicResourceOffloadProtocol.Digest(string.Join("\n",d.StorageBindingHash,d.SourceVersion,d.ObjectKey,d.Size.ToString(System.Globalization.CultureInfo.InvariantCulture),expected,d.ContentType,target,config,run));
        private static void RequireTargetScope(string targetKey,string run) =>
            Need(targetKey!=null&&targetKey.StartsWith("_microi-hotspot/public/v",StringComparison.Ordinal)&&targetKey.Contains("/"+run+"/")
                &&!targetKey.Split('/').Any(x=>x.Length==0||x=="."||x=="..")&&targetKey.IndexOfAny(new[]{'\\','%','?','#','\r','\n'})<0,"LargeTransferTargetScopeInvalid");
        internal static Task<JObject> AdvanceAsync(OsClientSecret sourceClient,OsClientSecret targetClient,PublicSourceObjectDescriptor descriptor,
            string expectedSha256,string targetKey,string targetConfigHash,string runId,JObject progress,IMicroiLockLease lease,Func<JObject,Task> save,CancellationToken token)
        {
            var target=MicroiEngine.HDFSFactory(HDFSType.MinIO);
            return AdvanceCoreAsync(sourceClient,targetClient,descriptor,expectedSha256,targetKey,targetConfigHash,runId,progress,lease,save,token,
                MicroiEngine.GetService<IPublicSourceObjectStore>(),target,target as IPublicResourceMultipartStore);
        }
        internal static Task<JObject> AbandonAsync(OsClientSecret targetClient,string targetConfigHash,JObject progress,IMicroiLockLease lease,Func<JObject,Task> save,CancellationToken token)
        {
            var target=MicroiEngine.HDFSFactory(HDFSType.MinIO);
            return AbandonCoreAsync(targetClient,targetConfigHash,progress,lease,save,token,target,target as IPublicResourceMultipartStore);
        }
        internal static async Task<JObject> AbandonCoreAsync(OsClientSecret targetClient,string config,JObject progress,IMicroiLockLease lease,Func<JObject,Task> save,CancellationToken caller,IMicroiHDFS target,IPublicResourceMultipartStore multipart)
        {
            Need(progress!=null&&(progress.Value<string>("Contract")=="PublicResourceLargeAssetTransfer/1"||progress.Value<string>("Contract")==CaptureContract)&&PublicResourceOffloadProtocol.Hash(config)
                &&progress.Value<string>("TargetConfigHash")==config&&PublicResourceOffloadProtocol.Hash(progress.Value<string>("ScopeHash")),"LargeTransferCleanupBindingMismatch");
            var prefix=ValidatedStagingPrefix(progress,config);Need(progress.Value<string>("StagingPrefix")==prefix,"LargeTransferCleanupScopeMismatch");
            using var lifetime=new PublicResourceLeaseCancellation(lease,caller);using var step=CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);step.CancelAfter(TimeSpan.FromSeconds(120));var token=step.Token;
            async Task Persist(){token.ThrowIfCancellationRequested();await lease.EnsureHeldAsync().ConfigureAwait(false);await save(progress).ConfigureAwait(false);}
            progress["Abandoned"]=true;
            if(progress.Value<bool?>("MultipartAborted")!=true&&progress.Value<bool?>("Complete")!=true){
                var upload=progress.Value<string>("UploadId");
                if(progress.Value<string>("Contract")==CaptureContract)Need(string.IsNullOrEmpty(upload),"LargeTransferCleanupScopeMismatch");
                if(string.IsNullOrEmpty(upload)&&new[]{"BeginMultipart","CopyParts","Completing"}.Contains(progress.Value<string>("Phase")))upload=await multipart.FindReplicaUploadAsync(targetClient,progress.Value<string>("TargetKey"),lease,token).ConfigureAwait(false);
                if(!string.IsNullOrEmpty(upload))await multipart.AbortReplicaAsync(targetClient,progress.Value<string>("TargetKey"),upload,lease,token).ConfigureAwait(false);
                progress["MultipartAborted"]=true;await Persist().ConfigureAwait(false);return progress;
            }
            var rows=(progress["Chunks"] as JArray??new JArray()).OfType<JObject>().ToList();if(progress["PendingChunk"] is JObject pending)rows.Add(pending);
            foreach(var row in rows){if(row.Value<bool?>("PrivateChunkDeleted")==true)continue;int index=row.Value<int>("Index");Need(index>=0&&index<256&&row.Value<string>("TargetKey")==prefix+index.ToString("D6"),"LargeTransferCleanupScopeMismatch");
                await lease.EnsureHeldAsync().ConfigureAwait(false);var result=await target.DeleteObject(new HDFSParam{ClientModel=targetClient,Limit=true,FileFullPath=row.Value<string>("TargetKey"),TimeoutSeconds=30,CancellationToken=token}).ConfigureAwait(false);token.ThrowIfCancellationRequested();Need(result.Code==1,"LargeTransferCleanupPending");row["PrivateChunkDeleted"]=true;await Persist().ConfigureAwait(false);return progress;
            }
            progress["AbandonComplete"]=true;await Persist().ConfigureAwait(false);return progress;
        }
        internal static async Task<JObject> AdvanceCoreAsync(OsClientSecret sourceClient,OsClientSecret targetClient,PublicSourceObjectDescriptor d,
            string expected,string targetKey,string config,string run,JObject progress,IMicroiLockLease lease,Func<JObject,Task> save,CancellationToken caller,
            IPublicSourceObjectStore source,IMicroiHDFS target,IPublicResourceMultipartStore multipart)
        {
            Need(source!=null&&target!=null&&multipart!=null&&lease!=null&&save!=null,"LargeTransferCapabilityMissing");
            GenericPublicResourcePlanner.ObjectKey(d?.ObjectKey);
            Need(d.PublicReadVerified&&d.Size>0&&d.Size<=2L*1024*1024*1024&&PublicResourceOffloadProtocol.Hash(expected)
                &&PublicResourceOffloadProtocol.Hash(config)&&PublicResourceOffloadProtocol.Hash(d.StorageBindingHash)
                &&Regex.IsMatch(run??"",@"\A[a-f0-9]{32}\z")&&!string.IsNullOrWhiteSpace(d.SourceVersion),"LargeTransferAuthorityRequired");
            RequireTargetScope(targetKey,run);
            var scope=Scope(d,expected,targetKey,config,run);
            var expectedMime=ObjectStorageContentTypes.GetContentType(d.ObjectKey);
            using var lifetime=new PublicResourceLeaseCancellation(lease,caller);using var step=CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);step.CancelAfter(TimeSpan.FromSeconds(120));var token=step.Token;
            async Task Persist(){token.ThrowIfCancellationRequested();await lease.EnsureHeldAsync().ConfigureAwait(false);token.ThrowIfCancellationRequested();await save(progress).ConfigureAwait(false);}
            token.ThrowIfCancellationRequested();await lease.EnsureHeldAsync().ConfigureAwait(false);
            var current=await source.DescribePublicObjectAsync(sourceClient,d.ObjectKey,token).ConfigureAwait(false);
            Need(current.PublicReadVerified&&current.StorageBindingHash==d.StorageBindingHash&&current.SourceVersion==d.SourceVersion&&current.ObjectKey==d.ObjectKey&&current.Size==d.Size,"LargeTransferSourceChanged");
            if(progress==null){progress=new JObject{["Contract"]="PublicResourceLargeAssetTransfer/1",["ScopeHash"]=scope,["TargetKey"]=targetKey,["TargetConfigHash"]=config,["RunId"]=run,["ExpectedSha256"]=expected,["Size"]=d.Size,["Phase"]="InspectTarget",["Chunks"]=new JArray(),["Parts"]=new JArray(),["StagingPrefix"]="_microi-hotspot/staging/large/v1/"+scope+"/"};await Persist().ConfigureAwait(false);}
            Need(progress.Value<string>("Contract")=="PublicResourceLargeAssetTransfer/1"&&progress.Value<string>("ScopeHash")==scope
                &&progress.Value<string>("TargetKey")==targetKey&&progress.Value<string>("TargetConfigHash")==config&&progress.Value<string>("RunId")==run
                &&progress.Value<string>("StagingPrefix")==ValidatedStagingPrefix(progress,config),"LargeTransferResumeIdentityMismatch");
            var chunks=progress["Chunks"] as JArray;var parts=progress["Parts"] as JArray;Need(chunks!=null&&parts!=null&&chunks.Count<=256&&parts.Count<=256,"LargeTransferProgressInvalid");
            Need(progress.Value<bool?>("Abandoned")!=true,"LargeTransferAbandoned");
            var phase=progress.Value<string>("Phase");
            if(phase=="Complete"){Need(progress.Value<string>("VerifiedSha256")==expected&&progress.Value<long>("VerifiedSize")==d.Size,"LargeTransferCompleteReceiptInvalid");return progress;}
            if(phase=="InspectTarget"||phase=="Completing"){
                var found=await multipart.DescribeReplicaAsync(targetClient,targetKey,token).ConfigureAwait(false);
                if(found.Exists){Need(found.Size==d.Size,"ExistingReplicaMismatch");progress["TargetETag"]=found.ETag;progress["TargetShaState"]=null;progress["VerifiedTargetBytes"]=0;progress["Phase"]="VerifyTarget";progress["ExistingTargetReconciled"]=phase=="InspectTarget";await Persist().ConfigureAwait(false);return progress;}
                if(phase=="InspectTarget"){progress["Phase"]=progress["NativeCaptureDescriptor"] is JObject?"BeginMultipart":"Stage";await Persist().ConfigureAwait(false);return progress;}
                Need(parts.Count==chunks.Count&&parts.Count>0,"LargeTransferPartSequenceInvalid");
                await multipart.CompleteReplicaAsync(targetClient,targetKey,progress.Value<string>("UploadId"),parts.OfType<JObject>().Select(p=>new PublicReplicaMultipartPart{Number=p.Value<int>("Number"),ETag=p.Value<string>("ETag")}).ToArray(),lease,token).ConfigureAwait(false);
                // A lost response is reconciled by HEAD before retrying this same completion.
                await Persist().ConfigureAwait(false);return progress;
            }
            if(phase=="Stage"){
                await StageOneAsync(sourceClient,targetClient,d,expected,progress,lease,Persist,token,source,target,false).ConfigureAwait(false);return progress;
            }
            if(phase=="BeginMultipart"){
                Need(progress.Value<long>("StagedBytes")==d.Size&&new PublicResourceResumableSha256(progress["AssemblyShaState"] as JObject).Finish()==expected,"LargeTransferSourceShaMismatch");
                progress["UploadId"]=await multipart.BeginOrResumeReplicaAsync(targetClient,targetKey,expectedMime,lease,token).ConfigureAwait(false);progress["Phase"]="CopyParts";await Persist().ConfigureAwait(false);return progress;
            }
            if(phase=="CopyParts"){
                Need(parts.Count<=chunks.Count,"LargeTransferPartSequenceInvalid");
                if(parts.Count==chunks.Count){progress["Phase"]="Completing";await Persist().ConfigureAwait(false);return progress;}
                var chunk=(JObject)chunks[parts.Count];Need(chunk.Value<int>("Index")==parts.Count&&chunk.Value<string>("TargetKey")==progress.Value<string>("StagingPrefix")+parts.Count.ToString("D6"),"LargeTransferChunkScopeInvalid");
                var etag=await multipart.CopyReplicaPartAsync(targetClient,targetKey,progress.Value<string>("UploadId"),parts.Count+1,chunk.Value<string>("TargetKey"),chunk.Value<long>("Length"),lease,token).ConfigureAwait(false);
                parts.Add(new JObject{["Number"]=parts.Count+1,["ETag"]=etag});await Persist().ConfigureAwait(false);return progress;
            }
            if(phase=="VerifyTarget"){
                var offset=progress.Value<long>("VerifiedTargetBytes");var hash=new PublicResourceResumableSha256(progress["TargetShaState"] as JObject);Need(offset==hash.Bytes&&offset>=0&&offset<d.Size&&offset%ChunkBytes==0,"LargeTransferVerifyOffsetInvalid");
                var length=Math.Min(ChunkBytes,d.Size-offset);using var bytes=new MemoryStream((int)length);using(var bounded=new PublicResourceBoundedWriteStream(bytes,length))await multipart.ReadReplicaRangeAsync(targetClient,targetKey,progress.Value<string>("TargetETag"),d.Size,offset,length,bounded,token).ConfigureAwait(false);
                var block=bytes.ToArray();Need(block.LongLength==length,"LargeTransferTargetTruncated");var index=(int)(offset/ChunkBytes);var chunkHash=Hash(block);
                if(progress.Value<bool?>("ExistingTargetReconciled")==true&&chunks.Count==index){chunks.Add(new JObject{["Index"]=index,["Offset"]=offset,["Length"]=length,["Sha256"]=chunkHash,["TargetKey"]=null,["PrivateChunkDeleted"]=true});}
                else{Need(index<chunks.Count&&chunks[index].Value<long>("Offset")==offset&&chunks[index].Value<long>("Length")==length&&chunks[index].Value<string>("Sha256")==chunkHash,"LargeTransferTargetChunkMismatch");}
                hash.Append(block,block.Length);progress["TargetShaState"]=hash.Save();progress["VerifiedTargetBytes"]=hash.Bytes;
                if(hash.Bytes==d.Size){Need(hash.Finish()==expected,"LargeTransferTargetShaMismatch");progress["VerifiedSha256"]=expected;progress["VerifiedSize"]=d.Size;progress["Phase"]="MetadataCheck";}
                await Persist().ConfigureAwait(false);return progress;
            }
            if(phase=="MetadataCheck"||phase=="MetadataRepair"){
                var found=await multipart.DescribeReplicaAsync(targetClient,targetKey,token).ConfigureAwait(false);Need(found.Exists&&found.Size==d.Size,"LargeTransferMetadataIdentityChanged");
                bool correct=string.Equals((found.ContentType??"").Split(';')[0].Trim(),expectedMime.Split(';')[0].Trim(),StringComparison.OrdinalIgnoreCase);
                if(phase=="MetadataRepair"&&correct){progress["TargetETag"]=found.ETag;progress["VerifiedTargetBytes"]=0;progress["TargetShaState"]=null;progress["Phase"]="VerifyTarget";await Persist().ConfigureAwait(false);return progress;}
                Need(found.ETag==progress.Value<string>("TargetETag"),"LargeTransferMetadataIdentityChanged");
                if(correct){progress["Phase"]="Cleanup";await Persist().ConfigureAwait(false);return progress;}
                if(phase=="MetadataCheck"){progress["Phase"]="MetadataRepair";await Persist().ConfigureAwait(false);return progress;}
                await multipart.RepairReplicaMetadataAsync(targetClient,targetKey,found.ETag,expectedMime,lease,token).ConfigureAwait(false);
                // Reconcile after the mutation and redo full raw SHA by bounded ranges,
                // even if the S3 server retained the same ETag across a metadata COPY.
                await Persist().ConfigureAwait(false);return progress;
            }
            if(phase=="Cleanup"){
                foreach(var chunk in chunks.OfType<JObject>()){
                    if(chunk.Value<bool?>("PrivateChunkDeleted")==true)continue;
                    Need(chunk.Value<string>("TargetKey")==progress.Value<string>("StagingPrefix")+chunk.Value<int>("Index").ToString("D6"),"LargeTransferChunkScopeInvalid");await lease.EnsureHeldAsync().ConfigureAwait(false);
                    var deleted=await target.DeleteObject(new HDFSParam{ClientModel=targetClient,Limit=true,FileFullPath=chunk.Value<string>("TargetKey"),TimeoutSeconds=30,CancellationToken=token}).ConfigureAwait(false);
                    token.ThrowIfCancellationRequested();Need(deleted.Code==1,"LargeTransferCleanupPending");chunk["PrivateChunkDeleted"]=true;await Persist().ConfigureAwait(false);return progress;
                }
                progress["Phase"]="Complete";progress["Complete"]=true;progress["CompletedAtUtc"]=DateTimeOffset.UtcNow.ToUnixTimeSeconds();await Persist().ConfigureAwait(false);return progress;
            }
            throw new InvalidOperationException("LargeTransferPhaseInvalid");
        }
    }
}
