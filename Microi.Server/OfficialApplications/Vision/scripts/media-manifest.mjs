import fs from 'node:fs';
// 两张内部事实表不增加普通编辑菜单；请求始终经过当前用户权限和固定域封存校验。
const text=(name,label,size=120,extra={})=>({name,label,type:`varchar(${size})`,component:'Text',readonly:1,...extra});
const integer=(name,label)=>({name,label,type:'int',component:'NumberText',readonly:1});
const hidden=(name,label,type='mediumtext')=>({name,label,type,component:'Textarea',formWidth:24,visible:0,appVisible:0,readonly:1});
const seconds=(name,label)=>({name,label,type:'decimal(18,6)',component:'NumberText',readonly:1});
export const manifest={name:'视觉录像可信对象与原时刻投影',tables:[
 {name:'mci_vision_media_object',description:'已校验公开上传的固定媒体登记；普通调用者不能传入任意来源地址。',readPrimary:1,fields:[
  text('AssetId','媒体编号',32),text('ObjectId','公开对象编号',128),text('StorageBindingHash','存储绑定摘要',64),hidden('PublicUrl','已验证公开地址','text'),
  {name:'Bytes',label:'文件字节数',type:'bigint',component:'NumberText',readonly:1},text('Sha256','文件完整摘要',64),integer('BlockBytes','校验块字节数'),hidden('BlockHashesJson','服务端分块校验清单'),seconds('Duration','录像时长秒'),seconds('TimelineStartSeconds','录像起点秒'),text('Status','登记状态',20),integer('IsExample','授权示例'),hidden('RegistrySeal','登记完整性凭证','varchar(100)')],
  indexes:[{name:'uk_vision_media_asset',columns:['AssetId'],unique:true},{name:'ix_vision_media_owner',columns:['UserId','Status'],unique:false}]},
 {name:'mci_vision_monitor_frame',description:'本人会话已验签的原视频时刻结果；前瞻缓存不改变播放器当前统计。',readPrimary:1,fields:[
  text('SessionId','巡检会话ID',36),text('SessionNo','巡检会话号',80),integer('Generation','分析代次'),integer('Sequence','帧序号'),text('AssetId','媒体编号',32),text('ObjectId','公开对象编号',128),text('SourceSha256','录像完整摘要',64),seconds('Time','原录像时刻秒'),text('RulesSha256','巡检规则摘要',64),text('Model','节点模型签名',180),text('ObservationSha256','原观测摘要',64),hidden('OriginalFrameJson','原帧定位与时刻'),hidden('ResultJson','受信原时刻统计'),hidden('StateJson','受信累计状态'),hidden('ProjectionSeal','投影完整性凭证','varchar(100)'),hidden('ReviewJson','原时刻候选复核'),hidden('ReviewSeal','行为复核完整性凭证','varchar(100)'),integer('ReviewRevision','复核版本')],
  indexes:[{name:'uk_vision_frame_sequence',columns:['SessionId','Generation','Sequence'],unique:true},{name:'ix_vision_frame_window',columns:['SessionId','Generation','Time'],unique:false}]},
 {name:'mci_vision_monitor_session',fields:[hidden('TimelineStateJson','前瞻分析游标')]}
 ],engines:[{apiEngineKey:'platform-vision-media',apiName:'可信录像对象与原时刻分析',category:'视觉引擎',enableLog:false,v8Limit:false,code:fs.readFileSync(new URL('../engines/platform-vision-media.js',import.meta.url),'utf8')}]
};
if(process.argv[2])fs.writeFileSync(process.argv[2],JSON.stringify(manifest,null,2));
