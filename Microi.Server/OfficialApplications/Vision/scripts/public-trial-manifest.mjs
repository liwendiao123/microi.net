import fs from 'node:fs'
// 默认关闭；安装/升级只补字段，绝不替租户启用匿名或导出其示例素材。
// 当前generator不透传AllowAnonymous/Timeout/RateLimit；不能将声明误当生效。
// 发布者须用microi_set_engine_anonymous开启该固定入口，并用专用元数据工具
// 回读AllowAnonymous=1、EnableLog=0与实际Timeout/RateLimit；日志禁止参数/结果。
// 原子限额由正文Redis计数承担，节点原生容量/排空门独立生效。
export const manifest={name:'视觉引擎受限公开试用',tables:[{name:'mci_vision_profile',fields:[{name:'EnablePublicTrial',label:'启用受限公开试用',type:'int',component:'Switch',defaultValue:0,description:'明确授权匿名相机/公开示例的有界人员、安全帽和手机候选；不开放私有媒体、人员、身份或图库。'}]}],engines:[{apiEngineKey:'platform-vision-public-trial',apiName:'视觉引擎受限公开试用',category:'视觉引擎',code:fs.readFileSync(new URL('../engines/platform-vision-public-trial.js',import.meta.url),'utf8'),enableLog:false,logParam:false,logResult:false,v8Limit:true}]}
