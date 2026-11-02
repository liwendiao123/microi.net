import fs from 'node:fs';
import {loadRuntimeSource} from './load-runtime-source.mjs';
const f=(name,label,type='varchar(120)',component='Text',extra={})=>({name,label,type,component,tableWidth:160,...extra});
const fields=[f('SessionNo','巡检会话号','varchar(80)','Text',{notEmpty:1}),f('Title','巡检名称'),f('SourceKind','采集来源','varchar(30)','Select',{configSource:{sourceType:'KeyValue',items:[{Key:'File',Value:'录像文件'},{Key:'Camera',Value:'实时摄像头'},{Key:'Gateway',Value:'监控视频流'}]}}),f('AssetId','媒体编号','varchar(80)'),f('Status','会话状态','varchar(30)','Select',{configSource:{sourceType:'KeyValue',items:[{Key:'Active',Value:'巡检中'},{Key:'Closed',Value:'已结束'}]}}),f('Revision','状态版本','int','NumberText'),f('RulesJson','区域与时序规则','mediumtext','CodeEditor',{formWidth:24}),f('StateJson','受信巡检状态','mediumtext','CodeEditor',{formWidth:24,visible:0,appVisible:0}),f('ResultJson','巡检统计报告','mediumtext','CodeEditor',{formWidth:24,readonly:1})];
export const manifest={name:'视觉引擎视频巡检扩展',tables:[{name:'mci_vision_monitor_session',description:'当前租户视频巡检会话；状态由受信签名检测帧推进，本人权限隔离。',readPrimary:1,fields,formBanner:{enabled:true,titleField:'Title',subtitleField:'SessionNo',icon:'fas fa-video',tagFields:[{Field:'Status',Label:'状态'}],metrics:[{Field:'Revision',Label:'已分析帧'}]},indexes:[{name:'uk_vision_monitor_session',columns:['SessionNo'],unique:true},{name:'ix_vision_monitor_owner_time',columns:['UserId','UpdateTime'],unique:false}]},{name:'mci_vision_person',description:'巡检员工与受邀访客的准入登记；人脸模板受当前租户和接口保护，默认不保存原图。',readPrimary:1,formBanner:{enabled:true,titleField:'Name',subtitleField:'PersonNo',icon:'fas fa-id-badge',tagFields:[{Field:'Kind',Label:'准入类型'}]},fields:[f('PersonNo','人员编号','varchar(80)'),f('Name','人员姓名','varchar(100)'),f('Kind','准入类型','varchar(30)','Select',{configSource:{sourceType:'KeyValue',items:[{Key:'Employee',Value:'员工'},{Key:'Invitation',Value:'受邀访客'}]}}),f('ValidFrom','准入开始','varchar(40)','Text'),f('ValidUntil','准入结束','varchar(40)','Text'),f('Enabled','启用','int','Switch'),f('ZoneIds','准入区域编号','mediumtext','Textarea',{formWidth:24}),f('FaceModel','人脸模型','varchar(80)'),f('ConsentAt','录入授权确认时间','varchar(30)'),f('FaceCipher','受保护人脸模板','mediumtext','Textarea',{formWidth:24,visible:0,appVisible:0})],indexes:[{name:'uk_vision_person_no',columns:['PersonNo'],unique:true},{name:'ix_vision_person_enabled_kind',columns:['Enabled','Kind'],unique:false}]}],engines:[{apiEngineKey:'platform-vision-monitor',apiName:'视频巡检状态与统计',category:'视觉引擎',code:fs.readFileSync(new URL('../engines/platform-vision-monitor.js',import.meta.url),'utf8'),v8Limit:false}]};
// 仅发布可空配置字段；各租户的采集授权和私有示例清单不随官方应用分发。
manifest.tables.push({name:'mci_vision_profile',indexes:[{name:'uk_mci_vision_profile_key',columns:['ProfileKey'],unique:true}],fields:[
 f('AutoCaptureFaces','自动采集合格人脸','int','Switch',{description:'仅管理员授权后采集私有人脸样本；不会赋予人员准入权限。'}),
 f('ExampleVideosJson','示例监控清单','mediumtext','CodeEditor',{formWidth:24,description:'当前租户私有录像的编号和名称；不保存凭据或外部地址。'}),
 f('CaptureReceiptsJson','采集幂等回执','mediumtext','Textarea',{formWidth:24,visible:0,appVisible:0,readonly:1,description:'短期帧幂等回执，不包含图片、向量和凭据。'})
]});
manifest.tables.push({name:'mci_vision_sample',fields:[
 f('CaptureMetadataJson','采集来源凭证','mediumtext','Textarea',{formWidth:24,visible:0,appVisible:0,readonly:1,description:'会话、原帧序号和摘要、质量凭证；不含原图和模板。'})
]});
manifest.engines[0].enableLog=false;
manifest.engines.push(
 {apiEngineKey:'platform-vision-runtime',apiName:'视觉识别与授权人脸图库',category:'视觉引擎',code:loadRuntimeSource(),enableLog:false},
 {apiEngineKey:'platform-vision-edge-relay',apiName:'视觉节点安全中继',category:'视觉引擎',code:fs.readFileSync(new URL('../engines/platform-vision-edge-relay.js',import.meta.url),'utf8'),enableLog:false}
);
if(process.argv[2])fs.writeFileSync(process.argv[2],JSON.stringify(manifest,null,2));
