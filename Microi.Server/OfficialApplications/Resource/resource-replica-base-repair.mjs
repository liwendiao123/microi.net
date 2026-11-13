import {createHash} from 'node:crypto';
import {canonicalizeResource,normalizeText} from './resource-sync-core.mjs';
import {applicationStorePackageName,publishedApplicationStoreReplicaMappings,getEmbeddedEngineSource} from './application-store-replica-sync.mjs';
const sha=value=>createHash('sha256').update(value).digest('hex');

// 只修复已发布且四方收敛的单个副本回执；不修远端、不改候选、不把控制面的待合包状态当成收敛。
export function planConvergedReplicaBaseRepair({name,basePackage,remotePackage,previousBase,local,remote}){
 const mapping=publishedApplicationStoreReplicaMappings.find(item=>item.resourceName===name);
 if(!mapping)throw Error('ConvergedReplicaRepairResourceRejected');
 const canonicalBase=canonicalizeResource(applicationStorePackageName,basePackage),canonicalRemote=canonicalizeResource(applicationStorePackageName,remotePackage);
 if(canonicalBase!==canonicalRemote)throw Error('ConvergedReplicaRepairPackageDrift');
 const embedded=getEmbeddedEngineSource(canonicalRemote,mapping.apiEngineKey);
 if(normalizeText(local)!==normalizeText(remote)||normalizeText(remote)!==normalizeText(embedded))throw Error('ConvergedReplicaRepairSourceDrift');
 const content=canonicalizeResource(name,remote);
 return {name,content,changed:canonicalizeResource(name,previousBase)!==content,proof:{Resource:name,StoreSha256:sha(canonicalRemote),PreviousBaseSha256:sha(previousBase),NewBaseSha256:sha(content),LocalSha256:sha(canonicalizeResource(name,local)),RemoteSha256:sha(canonicalizeResource(name,remote)),EmbeddedSha256:sha(canonicalizeResource(name,embedded)),RemoteWrites:0}};
}

// 独立控制面已发布而复合包尚未发布时，仅归位提前推进的单项回执；新版源码必须在本地和官网完全相同。
// 不改新版源码、包、远端或其它回执，不把待合包状态称为收敛。
export function planPublishedControlCommonBaseRepair({basePackage,remotePackage,previousBase,local,remote}){
 const name='official-resource-api.js',mapping=publishedApplicationStoreReplicaMappings.find(item=>item.resourceName===name);
 const base=canonicalizeResource(applicationStorePackageName,basePackage),published=canonicalizeResource(applicationStorePackageName,remotePackage);
 if(base!==published)throw Error('PublishedControlCommonBasePackageDrift');
 const embedded=canonicalizeResource(name,getEmbeddedEngineSource(published,mapping.apiEngineKey));
 const current=canonicalizeResource(name,local),incoming=canonicalizeResource(name,remote),before=canonicalizeResource(name,previousBase);
 if(current!==incoming)throw Error('PublishedControlCommonBaseSourceDrift');
 if(before!==current&&before!==embedded)throw Error('PublishedControlCommonBaseUnknownReceipt');
 const version=value=>{const match=value.match(/\bVersion:\s*v?([0-9]{1,6})\.([0-9]{1,6})\.([0-9]{1,6})\b/i);if(!match)throw Error('PublishedControlCommonBaseVersionMissing');return match.slice(1).map(Number);};
 const oldVersion=version(embedded),newVersion=version(current);
 let comparison=0;for(let index=0;index<3&&!comparison;index++)comparison=Math.sign(newVersion[index]-oldVersion[index]);
 if(comparison<=0)throw Error('PublishedControlCommonBaseRequiresPublishedNewerSource');
 return {name,content:embedded,changed:before!==embedded,proof:{Resource:name,Mode:'RestorePublishedCompositeCommonPoint',
  StoreSha256:sha(published),PreviousBaseSha256:sha(previousBase),NewBaseSha256:sha(embedded),
  LocalSha256:sha(current),RemoteSha256:sha(incoming),LatestSourcePreserved:true,LocalSourceWrites:0,RemoteWrites:0}};
}
