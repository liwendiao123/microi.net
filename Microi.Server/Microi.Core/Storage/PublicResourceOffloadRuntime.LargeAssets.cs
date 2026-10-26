using System;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
namespace Microi.net
{
 public static partial class PublicResourceOffloadRuntime
 {
  private static readonly HttpClient LargeDeliveryHttp=new HttpClient(new HttpClientHandler{AllowAutoRedirect=false,UseCookies=false}){Timeout=Timeout.InfiniteTimeSpan};
  private static async Task<bool> ProcessCurrentPendingRevocationAsync(Binding b,JObject state,IMicroiHDFS target,IMicroiLockLease lease,CancellationToken token)
  {
   var revoked=await RevokeAppPublicationsAsync(b,state,target,lease,token).ConfigureAwait(false);if(!revoked)return false;
   if(state.Value<bool?>("Enabled")==false||state.Value<bool?>("LargeTransferAbandonPending")==true)
   {await CleanupCurrentLargeTransfersAsync(b,state,lease,token).ConfigureAwait(false);state["LargeTransferAbandonPending"]=false;await WriteAsync(b,state.Value<string>("SourceTenant"),state.Value<string>("AppKey"),state,lease).ConfigureAwait(false);}
   return state.Value<bool?>("Enabled")!=false;
  }
  private static async Task HandleCurrentPreparationFailureAsync(Binding b,JObject state,Exception error,IMicroiLockLease lease,CancellationToken token)
  {
   state["HealthValidUntilUtc"]=0;
   bool invalidated=state.Value<bool?>("Enabled")==false||new[]{"PublicSourceChangedDuringCopy","PublicSourceBindingChanged","LargeTransferSourceChanged","CurrentPublicSourceAclRequired"}.Contains(error.Message);
   if(invalidated)state["LargeTransferAbandonPending"]=true;
   bool revoked=true;
   if(error.Message!="LegacySourceBindingUnproven"&&(state["PublishedRuns"] as JArray)?.OfType<JObject>().Any(x=>x.Value<bool?>("AnonymousRevoked")!=true)==true)
    revoked=await RevokeAppPublicationsAsync(b,state,MicroiEngine.HDFSFactory(HDFSType.MinIO),lease,token).ConfigureAwait(false);
   // A transient failure or an unknown PUT acknowledgement is not invalidation.
   // The private, signed chunk ledger survives public revocation and resumes next tick.
   // Abandon only an explicit stop or an authoritative source identity/ACL change.
   if(revoked&&invalidated){await CleanupCurrentLargeTransfersAsync(b,state,lease,token).ConfigureAwait(false);state["LargeTransferAbandonPending"]=false;}
   state["LastErrorCode"]=error is InvalidOperationException&&SafeCode(error.Message)?error.Message:"ReplicaOperationFailed";
   var attempt=Math.Min(10,state.Value<int>("Attempt")+1);state["Attempt"]=attempt;state["RetryAtUtc"]=DateTimeOffset.UtcNow.AddMinutes(Math.Min(60,Math.Pow(2,attempt))).ToUnixTimeSeconds();
   await WriteAsync(b,state.Value<string>("SourceTenant"),state.Value<string>("AppKey"),state,lease).ConfigureAwait(false);
  }
  private static async Task CopyCurrentAssetInStepsAsync(Binding b,OsClientSecret sourceClient,JObject state,JObject asset,IMicroiLockLease lease,CancellationToken token)
  {
   // Preserve the established streaming path above the bounded resumable protocol ceiling.
   if(asset.Value<long>("Size")>2L*1024*1024*1024){await CopyVerifiedAssetAsync(MicroiEngine.HDFSFactory(HDFSType.Aliyun),sourceClient,MicroiEngine.HDFSFactory(HDFSType.MinIO),b.Client,asset,state.Value<string>("TargetPrefix")+asset.Value<string>("Path"),token).ConfigureAwait(false);return;}
   var frames=state["LargeTransfers"] as JObject;if(frames==null){frames=new JObject();state["LargeTransfers"]=frames;}var key=PublicResourceOffloadProtocol.Digest(asset.Value<string>("Path"));var progress=frames[key] as JObject;
   if(progress?.Value<bool?>("AbandonComplete")==true){frames.Remove(key);progress=null;}
   var source=MicroiEngine.GetService<IPublicSourceObjectStore>()??throw new InvalidOperationException("LargeTransferCapabilityMissing");
   var descriptor=progress?["SourceDescriptor"]?.ToObject<PublicSourceObjectDescriptor>()??await source.DescribePublicObjectAsync(sourceClient,asset.Value<string>("ObjectKey"),token).ConfigureAwait(false);
   if(descriptor.ObjectKey!=asset.Value<string>("ObjectKey")||descriptor.Size!=asset.Value<long>("Size"))throw new InvalidOperationException("LargeTransferAuthorityRequired");
   while(progress?.Value<bool?>("Complete")!=true){
    token.ThrowIfCancellationRequested();progress=await PublicResourceLargeAssetTransfer.AdvanceAsync(sourceClient,b.Client,descriptor,asset.Value<string>("Sha256"),state.Value<string>("TargetPrefix")+asset.Value<string>("Path"),b.ConfigHash,state.Value<string>("RunId"),progress,lease,async p=>{
     p["SourceDescriptor"]=new JObject{["ObjectKey"]=descriptor.ObjectKey,["StorageBindingHash"]=descriptor.StorageBindingHash,["SourceVersion"]=descriptor.SourceVersion,["ETag"]=descriptor.ETag,["Size"]=descriptor.Size,["ContentType"]=descriptor.ContentType,["PublicReadVerified"]=descriptor.PublicReadVerified};frames[key]=p;state["CurrentTransfer"]=new JObject{["Path"]=asset["Path"],["Phase"]=p["Phase"],["StagedBytes"]=p["StagedBytes"],["VerifiedTargetBytes"]=p["VerifiedTargetBytes"]};
     await WriteAsync(b,state.Value<string>("SourceTenant"),state.Value<string>("AppKey"),state,lease).ConfigureAwait(false);
    },token).ConfigureAwait(false);
   }
  }
  private static async Task CleanupCurrentLargeTransfersAsync(Binding b,JObject state,IMicroiLockLease lease,CancellationToken token)
  {
   foreach(var frame in (state["LargeTransfers"] as JObject??new JObject()).Properties().Select(x=>x.Value as JObject).Where(x=>x!=null)){
    if(frame.Value<bool?>("Complete")==true||frame.Value<bool?>("AbandonComplete")==true)continue;
    while(frame.Value<bool?>("AbandonComplete")!=true){token.ThrowIfCancellationRequested();await PublicResourceLargeAssetTransfer.AbandonAsync(b.Client,b.ConfigHash,frame,lease,
     p=>WriteAsync(b,state.Value<string>("SourceTenant"),state.Value<string>("AppKey"),state,lease),token).ConfigureAwait(false);}
   }
  }
  private static async Task VerifyCurrentAssetByRangesAsync(Binding b,JObject state,JObject asset,IMicroiLockLease lease,CancellationToken caller)
  {
   using var lifetime=new PublicResourceLeaseCancellation(lease,caller);caller=lifetime.Token;
   if(asset.Value<long>("Size")>2L*1024*1024*1024){await VerifyAnonymousAsync(b,state,asset,true,caller).ConfigureAwait(false);return;}
   var key=PublicResourceOffloadProtocol.Digest(asset.Value<string>("Path"));var transfer=(state["LargeTransfers"] as JObject)?[key] as JObject;
   // Upgrade of an already confirmed per-file checkpoint: reconcile its existing
   // target through bounded reads before relying on the new range ledger.
   if(transfer?.Value<bool?>("Complete")!=true){await CopyCurrentAssetInStepsAsync(b,OsClientExtend.GetClient(state.Value<string>("SourceTenant")),state,asset,lease,caller).ConfigureAwait(false);transfer=(JObject)state["LargeTransfers"][key];}
   if(transfer.Value<string>("VerifiedSha256")!=asset.Value<string>("Sha256")||transfer.Value<long>("VerifiedSize")!=asset.Value<long>("Size"))throw new InvalidOperationException("LargeTransferCompleteReceiptInvalid");
   var all=state["PublicRangeChecks"] as JObject;if(all==null){all=new JObject();state["PublicRangeChecks"]=all;}var check=all[key] as JObject;
   var url=PublicResourceOffloadProtocol.BackupUrl(b.Origin,b.Bucket,state.Value<string>("TargetPrefix"),asset.Value<string>("Path"));if(url==null)throw new InvalidOperationException("BackupContentTypeMismatch");
   var mime=ObjectStorageContentTypes.GetContentType(asset.Value<string>("Path")).Split(';')[0];var origin=PublicResourceOffloadProtocol.HttpsOrigin(b.Config.Value<string>("ApiBase"));
   var client=ReferenceEquals(b.DeliveryHttp,PublicHttp)?LargeDeliveryHttp:b.DeliveryHttp;
   async Task<HttpResponseMessage> Request(HttpMethod method,long? offset,long length,string etag,CancellationToken token){using var request=new HttpRequestMessage(method,url);request.Headers.TryAddWithoutValidation("Origin",origin);request.Headers.TryAddWithoutValidation("Accept-Encoding","identity");if(offset.HasValue){request.Headers.Range=new RangeHeaderValue(offset.Value,offset.Value+length-1);request.Headers.TryAddWithoutValidation("If-Match",etag);}return await client.SendAsync(request,HttpCompletionOption.ResponseHeadersRead,token).ConfigureAwait(false);}
   void Headers(HttpResponseMessage response,int status,long size){if((int)response.StatusCode!=status||response.Content.Headers.ContentLength!=size||!string.Equals(response.Content.Headers.ContentType?.MediaType,mime,StringComparison.OrdinalIgnoreCase)||response.Content.Headers.ContentEncoding.Any())throw new InvalidOperationException("BackupContentTypeMismatch");var cors=response.Headers.TryGetValues("Access-Control-Allow-Origin",out var values)?values.FirstOrDefault():null;if(cors!="*"&&cors!=origin)throw new InvalidOperationException("BackupPublicCorsMismatch");}
   async Task Save()=>await WriteAsync(b,state.Value<string>("SourceTenant"),state.Value<string>("AppKey"),state,lease).ConfigureAwait(false);
   using(var headBudget=CancellationTokenSource.CreateLinkedTokenSource(caller)){headBudget.CancelAfter(TimeSpan.FromSeconds(30));using var head=await Request(HttpMethod.Head,null,0,null,headBudget.Token).ConfigureAwait(false);Headers(head,200,asset.Value<long>("Size"));var etag=head.Headers.ETag?.ToString();if(string.IsNullOrEmpty(etag)||head.Headers.ETag.IsWeak)throw new InvalidOperationException("LargeTransferPublicETagRequired");
    if(check?.Value<string>("ETag")!=etag){check=new JObject{["ETag"]=etag,["VerifiedChunks"]=0,["Complete"]=false};all[key]=check;await Save().ConfigureAwait(false);}}
   var chunks=(JArray)transfer["Chunks"];
   while(check.Value<int>("VerifiedChunks")<chunks.Count){
    caller.ThrowIfCancellationRequested();await lease.EnsureHeldAsync().ConfigureAwait(false);var index=check.Value<int>("VerifiedChunks");var chunk=(JObject)chunks[index];var offset=chunk.Value<long>("Offset");var length=chunk.Value<long>("Length");
    if(chunk.Value<int>("Index")!=index||offset!=(long)index*PublicResourceLargeAssetTransfer.ChunkBytes||length!=Math.Min(PublicResourceLargeAssetTransfer.ChunkBytes,asset.Value<long>("Size")-offset))throw new InvalidOperationException("LargeTransferChunkSequenceInvalid");
    using var budget=CancellationTokenSource.CreateLinkedTokenSource(caller);budget.CancelAfter(TimeSpan.FromSeconds(120));using var response=await Request(HttpMethod.Get,offset,length,check.Value<string>("ETag"),budget.Token).ConfigureAwait(false);Headers(response,206,length);
    if(response.Content.Headers.ContentRange?.ToString()!=$"bytes {offset}-{offset+length-1}/{asset.Value<long>("Size")}"||response.Headers.ETag?.ToString()!=check.Value<string>("ETag"))throw new InvalidOperationException("LargeTransferPublicRangeMismatch");
    using var raw=await response.Content.ReadAsStreamAsync().ConfigureAwait(false);using var hash=new PublicResourceHashSink();using var bounded=new PublicResourceBoundedWriteStream(hash,length);await raw.CopyToAsync(bounded,65536,budget.Token).ConfigureAwait(false);
    if(hash.Bytes!=length||hash.Finish()!=chunk.Value<string>("Sha256"))throw new InvalidOperationException("LargeTransferPublicChunkMismatch");
    await lease.EnsureHeldAsync().ConfigureAwait(false);check["VerifiedChunks"]=index+1;await Save().ConfigureAwait(false);
   }
   check["Complete"]=true;check["VerifiedAtUtc"]=DateTimeOffset.UtcNow.ToUnixTimeSeconds();await Save().ConfigureAwait(false);
  }
 }
}
