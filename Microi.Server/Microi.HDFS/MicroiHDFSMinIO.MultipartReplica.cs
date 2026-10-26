using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Xml;
using System.Xml.Linq;
using Minio;
using Amazon.Runtime.Internal.Auth;
namespace Microi.net
{
    public partial class MicroiHDFSMinIO : IPublicResourceMultipartStore
    {
        private readonly HttpClient replicaWire;
        public MicroiHDFSMinIO() { }
        internal MicroiHDFSMinIO(HttpClient wire) { replicaWire=wire??throw new ArgumentNullException(nameof(wire)); }
        // Minio 7 exposes whole-object Copy but its multipart API is internal. These
        // exact S3 operations reuse the same native client binding; no URL or key/secret
        // can be supplied by V8 and no SDK reflection/private API is used.
        private static readonly HttpClient ReplicaMultipartHttp = new HttpClient(new HttpClientHandler { AllowAutoRedirect=false, UseCookies=false }) { Timeout=Timeout.InfiniteTimeSpan };
        internal static void RequireReplicaTarget(string key)
        {
            if(key==null || key.Length>1800 || !Regex.IsMatch(key,@"\A_microi-hotspot/public/v[23]/[A-Za-z0-9_-]+/[A-Za-z0-9_.-]+/[a-f0-9]{64}/[a-f0-9]{32}/[^\\%?#\x00-\x1f]+\z")
                ||key.Split('/').Any(p=>p.Length==0||p=="."||p==".."))throw new InvalidOperationException("LargeTransferTargetScopeInvalid");
        }
        private static void RequirePrivateChunk(string key, string targetKey)
        {
            if (key != null && Regex.IsMatch(key, @"\A_microi-hotspot/staging/large/v1/[a-f0-9]{64}/[0-9]{6}\z")) return;
            var legacy = Regex.Match(key ?? "", @"\A_microi-hotspot/private-staging/v3/[a-f0-9]{64}/[a-f0-9]{64}/(?<run>[a-f0-9]{32})/[0-9]{8}\z");
            var target = Regex.Match(targetKey ?? "", @"\A_microi-hotspot/public/v3/[A-Za-z0-9_-]+/[A-Za-z0-9_.-]+/[a-f0-9]{64}/(?<run>[a-f0-9]{32})/");
            if (!legacy.Success || !target.Success || legacy.Groups["run"].Value != target.Groups["run"].Value)
                throw new InvalidOperationException("LargeTransferPrivateScopeInvalid");
        }
        private static string XmlValue(XDocument doc,string name)=>doc.Descendants().FirstOrDefault(x=>x.Name.LocalName==name)?.Value;
        private static string ETag(string value)
        { if(string.IsNullOrWhiteSpace(value)||value.Length>200||value.Any(char.IsControl)||value.StartsWith("W/",StringComparison.Ordinal))throw new InvalidOperationException("LargeTransferETagInvalid");return value; }
        private static string Upload(string value)
        { if(string.IsNullOrWhiteSpace(value)||value.Length>1024||value.Any(char.IsControl))throw new InvalidOperationException("LargeTransferUploadIdInvalid");return value; }
        private static string EncodePath(string value)=>string.Join("/",value.Split('/').Select(Uri.EscapeDataString));
        private static string Hex(byte[] value)=>string.Concat(value.Select(x=>x.ToString("x2",CultureInfo.InvariantCulture)));
        private static byte[] Hash(byte[] value){using var sha=SHA256.Create();return sha.ComputeHash(value);}
        internal static HttpRequestMessage SignReplicaRequest(MinioConfig config, string bucket, string key, HttpMethod method,
            IDictionary<string,string> query, IDictionary<string,string> extraHeaders, byte[] payload, DateTimeOffset now)
        {
            if(!Regex.IsMatch(bucket??"",@"\A[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]\z"))throw new InvalidOperationException("LargeTransferBucketInvalid");
            var origin=new Uri(config.Endpoint.Contains("://")?config.Endpoint:(config.Secure?"https://":"http://")+config.Endpoint);
            if(!string.IsNullOrEmpty(origin.UserInfo)||origin.AbsolutePath!="/"||!string.IsNullOrEmpty(origin.Query)||!string.IsNullOrEmpty(origin.Fragment))throw new InvalidOperationException("LargeTransferEndpointInvalid");
            var canonicalPath="/"+bucket+(string.IsNullOrEmpty(key)?"":"/"+EncodePath(key));
            var qs=string.Join("&",(query??new Dictionary<string,string>()).Select(p=>new KeyValuePair<string,string>(Uri.EscapeDataString(p.Key),Uri.EscapeDataString(p.Value??""))).OrderBy(p=>p.Key,StringComparer.Ordinal).ThenBy(p=>p.Value,StringComparer.Ordinal).Select(p=>p.Key+"="+p.Value));
            var uri=new Uri(origin,canonicalPath+(qs.Length>0?"?"+qs:""));
            var date=now.UtcDateTime.ToString("yyyyMMdd",CultureInfo.InvariantCulture);var stamp=now.UtcDateTime.ToString("yyyyMMddTHHmmssZ",CultureInfo.InvariantCulture);
            payload=payload??Array.Empty<byte>();var digest=Hex(Hash(payload));
            var headers=new SortedDictionary<string,string>(StringComparer.Ordinal){["host"]=uri.Authority,["x-amz-content-sha256"]=digest,["x-amz-date"]=stamp};
            if(!string.IsNullOrEmpty(config.SessionToken))headers["x-amz-security-token"]=config.SessionToken;
            foreach(var p in extraHeaders??new Dictionary<string,string>()){if(p.Value==null||p.Value.Any(char.IsControl))throw new InvalidOperationException("LargeTransferHeaderInvalid");headers[p.Key.ToLowerInvariant()]=Regex.Replace(p.Value.Trim(),@"\s+"," ");}
            var names=string.Join(";",headers.Keys);var canonical=method.Method+"\n"+canonicalPath+"\n"+qs+"\n"+string.Concat(headers.Select(p=>p.Key+":"+p.Value+"\n"))+"\n"+names+"\n"+digest;
            var region=string.IsNullOrWhiteSpace(config.Region)?"us-east-1":config.Region;
            if(!Regex.IsMatch(region,@"\A[a-z0-9-]{1,80}\z"))throw new InvalidOperationException("LargeTransferRegionInvalid");
            var signature=AWS4Signer.ComputeSignature(config.AccessKey,config.SecretKey,region,now.UtcDateTime,"s3",names,canonical);
            var request=new HttpRequestMessage(method,uri);
            if(method==HttpMethod.Post||method==HttpMethod.Put)request.Content=new ByteArrayContent(payload);
            foreach(var p in headers){if(p.Key.StartsWith("content-",StringComparison.Ordinal)||p.Key=="expires")request.Content.Headers.TryAddWithoutValidation(p.Key,p.Value);else request.Headers.TryAddWithoutValidation(p.Key,p.Value);}
            request.Headers.TryAddWithoutValidation("Authorization",signature.ForAuthorizationHeader);
            return request;
        }
        private async Task<HttpResponseMessage> ReplicaRequestAsync(OsClientSecret client,string bucket,string key,HttpMethod method,
            IDictionary<string,string> query,IDictionary<string,string> headers,byte[] payload,IMicroiLockLease lease,CancellationToken token)
        {
            using var native=CreateMinioClient(client,false);
            if(string.IsNullOrWhiteSpace(native.Config.AccessKey)||string.IsNullOrWhiteSpace(native.Config.SecretKey))throw new InvalidOperationException("LargeTransferCredentialsMissing");
            using var request=SignReplicaRequest(native.Config,bucket,key,method,query,headers,payload,DateTimeOffset.UtcNow);
            token.ThrowIfCancellationRequested();if(lease!=null)await lease.EnsureHeldAsync().ConfigureAwait(false);token.ThrowIfCancellationRequested();
            try{return await (replicaWire??ReplicaMultipartHttp).SendAsync(request,HttpCompletionOption.ResponseHeadersRead,token).ConfigureAwait(false);}
            catch(OperationCanceledException){throw;}catch{throw new InvalidOperationException("LargeTransferRequestOutcomeUnknown");}
        }
        internal static async Task<XDocument> ReplicaXmlAsync(HttpResponseMessage response,CancellationToken token)
        {
            using var stream=await response.Content.ReadAsStreamAsync().ConfigureAwait(false);using var memory=new MemoryStream();var buffer=new byte[4096];int n;
            while((n=await stream.ReadAsync(buffer,0,buffer.Length,token).ConfigureAwait(false))>0){if(memory.Length+n>65536)throw new InvalidOperationException("LargeTransferReplyLimitExceeded");memory.Write(buffer,0,n);}
            memory.Position=0;
            try{using var reader=XmlReader.Create(memory,new XmlReaderSettings{DtdProcessing=DtdProcessing.Prohibit,XmlResolver=null,MaxCharactersInDocument=65536});var doc=XDocument.Load(reader);if(doc.Root?.Name.LocalName=="Error")throw new InvalidOperationException();return doc;}
            catch{throw new InvalidOperationException("LargeTransferReplyNotConfirmed");}
        }
        public async Task<PublicReplicaObjectIdentity> DescribeReplicaAsync(OsClientSecret client,string targetKey,CancellationToken token)
        {
            RequireReplicaTarget(targetKey);using var budget=CancellationTokenSource.CreateLinkedTokenSource(token);budget.CancelAfter(TimeSpan.FromSeconds(30));
            using var response=await ReplicaRequestAsync(client,GetBucketName(client,false),targetKey,HttpMethod.Head,null,null,null,null,budget.Token).ConfigureAwait(false);
            if(response.StatusCode==HttpStatusCode.NotFound)return new PublicReplicaObjectIdentity{Exists=false};
            if(response.StatusCode!=HttpStatusCode.OK||!response.Content.Headers.ContentLength.HasValue)throw new InvalidOperationException("LargeTransferTargetHeadUnknown");
            return new PublicReplicaObjectIdentity{Exists=true,Size=response.Content.Headers.ContentLength.Value,ETag=ETag(response.Headers.ETag?.ToString()),ContentType=response.Content.Headers.ContentType?.ToString()};
        }
        public async Task ReadReplicaRangeAsync(OsClientSecret client,string targetKey,string etag,long totalSize,long offset,long length,Stream destination,CancellationToken token)
        {
            RequireReplicaTarget(targetKey);ETag(etag);if(offset<0||length<=0||length>8L*1024*1024||offset>totalSize-length)throw new InvalidOperationException("LargeTransferRangeInvalid");
            using var budget=CancellationTokenSource.CreateLinkedTokenSource(token);budget.CancelAfter(TimeSpan.FromSeconds(120));
            var headers=new Dictionary<string,string>{["range"]=$"bytes={offset}-{offset+length-1}",["if-match"]=etag};
            using var response=await ReplicaRequestAsync(client,GetBucketName(client,false),targetKey,HttpMethod.Get,null,headers,null,null,budget.Token).ConfigureAwait(false);
            if(response.StatusCode!=HttpStatusCode.PartialContent||response.Content.Headers.ContentLength!=length||response.Content.Headers.ContentRange?.ToString()!=$"bytes {offset}-{offset+length-1}/{totalSize}"||response.Headers.ETag?.ToString()!=etag||response.Content.Headers.ContentEncoding.Any())throw new InvalidOperationException("LargeTransferRangeIdentityMismatch");
            using var stream=await response.Content.ReadAsStreamAsync().ConfigureAwait(false);using var bounded=new BoundedReadStream(stream,length,budget.Token);await bounded.CopyToAsync(destination,65536,budget.Token).ConfigureAwait(false);
            if(bounded.BytesRead!=length)throw new InvalidOperationException("LargeTransferRangeTruncated");
        }
        public async Task<string> FindReplicaUploadAsync(OsClientSecret client,string targetKey,IMicroiLockLease lease,CancellationToken token)
        {
            RequireReplicaTarget(targetKey);using var budget=CancellationTokenSource.CreateLinkedTokenSource(token);budget.CancelAfter(TimeSpan.FromSeconds(30));
            var bucket=GetBucketName(client,false);using(var listing=await ReplicaRequestAsync(client,bucket,"",HttpMethod.Get,new Dictionary<string,string>{{"uploads",""},{"prefix",targetKey},{"max-uploads","2"}},null,null,lease,budget.Token).ConfigureAwait(false)){
                if(listing.StatusCode!=HttpStatusCode.OK)throw new InvalidOperationException("LargeTransferUploadReconcileUnavailable");var doc=await ReplicaXmlAsync(listing,budget.Token).ConfigureAwait(false);
                if(doc.Root?.Name.LocalName!="ListMultipartUploadsResult"||XmlValue(doc,"IsTruncated")!="false"||XmlValue(doc,"Bucket")!=bucket||XmlValue(doc,"Prefix")!=targetKey)throw new InvalidOperationException("LargeTransferUploadReconcileAmbiguous");
                var uploads=doc.Descendants().Where(x=>x.Name.LocalName=="Upload").Where(x=>x.Elements().FirstOrDefault(y=>y.Name.LocalName=="Key")?.Value==targetKey).ToArray();
                if(uploads.Length>1)throw new InvalidOperationException("LargeTransferUploadReconcileAmbiguous");if(uploads.Length==1)return Upload(uploads[0].Elements().Single(x=>x.Name.LocalName=="UploadId").Value);
            }
            return null;
        }
        public async Task<string> BeginOrResumeReplicaAsync(OsClientSecret client,string targetKey,string contentType,IMicroiLockLease lease,CancellationToken token)
        {
            RequireReplicaTarget(targetKey);using var budget=CancellationTokenSource.CreateLinkedTokenSource(token);budget.CancelAfter(TimeSpan.FromSeconds(30));
            var bucket=GetBucketName(client,false);var found=await FindReplicaUploadAsync(client,targetKey,lease,budget.Token).ConfigureAwait(false);if(found!=null)return found;
            using var response=await ReplicaRequestAsync(client,bucket,targetKey,HttpMethod.Post,new Dictionary<string,string>{{"uploads",""}},new Dictionary<string,string>{{"content-type",contentType}},null,lease,budget.Token).ConfigureAwait(false);
            if(response.StatusCode!=HttpStatusCode.OK)throw new InvalidOperationException("LargeTransferUploadBeginUnknown");var started=await ReplicaXmlAsync(response,budget.Token).ConfigureAwait(false);
            if(started.Root?.Name.LocalName!="InitiateMultipartUploadResult"||XmlValue(started,"Bucket")!=bucket||XmlValue(started,"Key")!=targetKey)throw new InvalidOperationException("LargeTransferUploadIdentityMismatch");return Upload(XmlValue(started,"UploadId"));
        }
        public async Task<string> CopyReplicaPartAsync(OsClientSecret client,string targetKey,string uploadId,int partNumber,string privateChunkKey,long expectedLength,IMicroiLockLease lease,CancellationToken token)
        {
            RequireReplicaTarget(targetKey);RequirePrivateChunk(privateChunkKey,targetKey);Upload(uploadId);if(partNumber<1||partNumber>512||expectedLength<1||expectedLength>8L*1024*1024)throw new InvalidOperationException("LargeTransferPartInvalid");
            var sourceBucket=GetBucketName(client,true);var bucket=GetBucketName(client,false);if(sourceBucket==bucket)throw new InvalidOperationException("LargeTransferPrivateBucketRequired");
            using var budget=CancellationTokenSource.CreateLinkedTokenSource(token);budget.CancelAfter(TimeSpan.FromSeconds(120));string etag;
            using(var head=await ReplicaRequestAsync(client,sourceBucket,privateChunkKey,HttpMethod.Head,null,null,null,null,budget.Token).ConfigureAwait(false)){
                if(head.StatusCode!=HttpStatusCode.OK||head.Content.Headers.ContentLength!=expectedLength)throw new InvalidOperationException("LargeTransferPrivateChunkMissing");etag=ETag(head.Headers.ETag?.ToString());}
            using var response=await ReplicaRequestAsync(client,bucket,targetKey,HttpMethod.Put,new Dictionary<string,string>{{"uploadId",uploadId},{"partNumber",partNumber.ToString(CultureInfo.InvariantCulture)}},new Dictionary<string,string>{{"x-amz-copy-source","/"+sourceBucket+"/"+EncodePath(privateChunkKey)},{"x-amz-copy-source-if-match",etag}},null,lease,budget.Token).ConfigureAwait(false);
            if(response.StatusCode!=HttpStatusCode.OK)throw new InvalidOperationException("LargeTransferPartCopyUnknown");var doc=await ReplicaXmlAsync(response,budget.Token).ConfigureAwait(false);if(doc.Root?.Name.LocalName!="CopyPartResult")throw new InvalidOperationException("LargeTransferPartCopyUnknown");return ETag(XmlValue(doc,"ETag"));
        }
        public async Task CompleteReplicaAsync(OsClientSecret client,string targetKey,string uploadId,IReadOnlyList<PublicReplicaMultipartPart> parts,IMicroiLockLease lease,CancellationToken token)
        {
            RequireReplicaTarget(targetKey);Upload(uploadId);if(parts==null||parts.Count<1||parts.Count>512||parts.Select((p,i)=>p.Number!=i+1).Any(x=>x))throw new InvalidOperationException("LargeTransferPartSequenceInvalid");
            var xml=new XElement("CompleteMultipartUpload",parts.Select(p=>new XElement("Part",new XElement("PartNumber",p.Number),new XElement("ETag",ETag(p.ETag))))).ToString(SaveOptions.DisableFormatting);
            using var budget=CancellationTokenSource.CreateLinkedTokenSource(token);budget.CancelAfter(TimeSpan.FromSeconds(120));
            using var response=await ReplicaRequestAsync(client,GetBucketName(client,false),targetKey,HttpMethod.Post,new Dictionary<string,string>{{"uploadId",uploadId}},new Dictionary<string,string>{{"content-type","application/xml"}},Encoding.UTF8.GetBytes(xml),lease,budget.Token).ConfigureAwait(false);
            if(response.StatusCode!=HttpStatusCode.OK)throw new InvalidOperationException("LargeTransferCompleteUnknown");var doc=await ReplicaXmlAsync(response,budget.Token).ConfigureAwait(false);if(doc.Root?.Name.LocalName!="CompleteMultipartUploadResult"||XmlValue(doc,"Key")!=targetKey||XmlValue(doc,"Bucket")!=GetBucketName(client,false))throw new InvalidOperationException("LargeTransferCompleteUnknown");
        }
        public async Task RepairReplicaMetadataAsync(OsClientSecret client,string targetKey,string expectedETag,string contentType,IMicroiLockLease lease,CancellationToken token)
        {
            RequireReplicaTarget(targetKey);ETag(expectedETag);using var budget=CancellationTokenSource.CreateLinkedTokenSource(token);budget.CancelAfter(TimeSpan.FromSeconds(120));
            var bucket=GetBucketName(client,false);var headers=new Dictionary<string,string>{["x-amz-copy-source"]="/"+bucket+"/"+EncodePath(targetKey),["x-amz-copy-source-if-match"]=expectedETag,["x-amz-metadata-directive"]="REPLACE",["content-type"]=contentType};
            using(var head=await ReplicaRequestAsync(client,bucket,targetKey,HttpMethod.Head,null,null,null,null,budget.Token).ConfigureAwait(false)){
                if(head.StatusCode!=HttpStatusCode.OK||head.Headers.ETag?.ToString()!=expectedETag)throw new InvalidOperationException("LargeTransferMetadataIdentityChanged");
                if(head.Content.Headers.ContentEncoding.Any())throw new InvalidOperationException("LargeTransferEncodedTargetUnsupported");
                foreach(var h in head.Headers)if(h.Key.StartsWith("x-amz-meta-",StringComparison.OrdinalIgnoreCase))headers[h.Key.ToLowerInvariant()]=string.Join(",",h.Value);
                foreach(var name in new[]{"Cache-Control","Content-Disposition","Content-Language","Expires"}){
                    if(head.Headers.TryGetValues(name,out var v)||head.Content.Headers.TryGetValues(name,out v))headers[name.ToLowerInvariant()]=string.Join(",",v);
                }
            }
            using var response=await ReplicaRequestAsync(client,bucket,targetKey,HttpMethod.Put,null,headers,null,lease,budget.Token).ConfigureAwait(false);
            if(response.StatusCode!=HttpStatusCode.OK)throw new InvalidOperationException("LargeTransferMetadataRepairUnknown");var doc=await ReplicaXmlAsync(response,budget.Token).ConfigureAwait(false);
            if(doc.Root?.Name.LocalName!="CopyObjectResult"||string.IsNullOrEmpty(XmlValue(doc,"ETag")))throw new InvalidOperationException("LargeTransferMetadataRepairUnknown");
        }
        public async Task AbortReplicaAsync(OsClientSecret client,string targetKey,string uploadId,IMicroiLockLease lease,CancellationToken token)
        {
            RequireReplicaTarget(targetKey);Upload(uploadId);using var budget=CancellationTokenSource.CreateLinkedTokenSource(token);budget.CancelAfter(TimeSpan.FromSeconds(30));
            using var response=await ReplicaRequestAsync(client,GetBucketName(client,false),targetKey,HttpMethod.Delete,new Dictionary<string,string>{{"uploadId",uploadId}},null,null,lease,budget.Token).ConfigureAwait(false);
            if(response.StatusCode!=HttpStatusCode.NoContent&&response.StatusCode!=HttpStatusCode.NotFound)throw new InvalidOperationException("LargeTransferAbortUnknown");
        }
    }
}
