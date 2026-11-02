// 显式集成验收：只在指定MCP租户创建随机测试记录，finally删除本轮记录；不代表模型准确率。
const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {connect,unpack}=require('../scripts/mcp-client.cjs');
const profile=process.env.MICROI_VISION_PROFILE||'microi_itdos_api_microi_net';
function data(r){const u=unpack(r);return u.Result||u.Data||u;}
(async()=>{
 const key=fs.readFileSync(process.env.MICROI_VISION_TEST_KEY_FILE,'utf8').trim();
 const client=await connect(profile),cleanup=[];let checks=0;
 const run=async args=>{const r=data(await client.call('microi_run_engine',{apiEngineKey:'platform-vision-monitor',params:args,confirmExecution:'platform-vision-monitor'}));assert.equal(r.Code,1,r.Msg);return r.Data};
 const signed=(frame)=>{const observation=JSON.stringify(frame);return {Observation:observation,Signature:crypto.createHmac('sha256',key).update(observation).digest('base64')}};
 const denied=async args=>{let rejected=false;try{await run(args)}catch{rejected=true}assert.ok(rejected);checks++};
 try{
  const user=data(await client.call('microi_run_engine',{apiEngineKey:'platform-current-user',params:{},confirmExecution:'platform-current-user'})).Data;
  const session='vision-accept-'+crypto.randomUUID();
  const points=[{x:0,y:0},{x:1,y:0},{x:1,y:1},{x:0,y:1}];
  let row=await run({Action:'Create',SessionNo:session,Title:'协议模拟验收（非识别准确率）',SourceKind:'File',Rules:{confirmSeconds:0,graceSeconds:2,maxGapSeconds:3,zones:[{id:'station',name:'协议测试区域',kind:'Workstation',points}]}});
  cleanup.push(['mci_vision_monitor_session',row.Id]);let revision=row.Revision;
  let last;
  for(let i=0;i<7;i++){
   last={owner:user.Id,tenant:'iTdos',session,sequence:i+1,time:i,wallTimeMs:Date.now(),valid:true,detections:i<2||i>=5?[{label:'person',score:.95,box:{x:.2,y:.2,w:.2,h:.5}}]:[]};
   row=await run({Action:'Process',SessionNo:session,...signed(last),ExpectedRevision:revision});revision=row.Revision;
  }
  assert.equal(row.Result.zones[0].absenceCount,1);assert.equal(row.Result.zones[0].awaySeconds,3);assert.equal(row.Result.zones[0].attendance,.5);checks+=3;
  const repeated=await run({Action:'Process',SessionNo:session,...signed(last),ExpectedRevision:revision});assert.equal(repeated.Revision,revision);checks++;
  const old=await run({Action:'Process',SessionNo:session,...signed({...last,sequence:1,time:0}),ExpectedRevision:revision});assert.equal(old.Revision,revision);checks++;
  const before=row.Result.observedSeconds;
  const review={...last,action:'Review',detections:[{...last.detections[0],phoneUse:true,behaviorScore:.95}]};
  row=await run({Action:'Review',SessionNo:session,...signed(review),ExpectedRevision:revision});revision=row.Revision;
  assert.equal(row.Result.observedSeconds,before);assert.equal(row.Result.events.filter(e=>e.kind==='PhoneUse').length,1);checks+=2;
  row=await run({Action:'Review',SessionNo:session,...signed(review),ExpectedRevision:revision});revision=row.Revision;
  assert.equal(row.Result.events.filter(e=>e.kind==='PhoneUse').length,1);checks++;
  await denied({Action:'Process',SessionNo:session,Observation:'{}',Signature:'0'.repeat(44),ExpectedRevision:revision});
  await denied({Action:'Process',SessionNo:session,...signed({...last,owner:'other-user',sequence:8}),ExpectedRevision:revision});
  await denied({Action:'Process',SessionNo:session,...signed({...last,tenant:'other-tenant',sequence:8}),ExpectedRevision:revision});
  await denied({Action:'Process',SessionNo:session,...signed({...last,wallTimeMs:Date.now()-200000,sequence:8}),ExpectedRevision:revision});
  await denied({Action:'Process',SessionNo:session,...signed({...last,sequence:8,time:7}),ExpectedRevision:0});
  const personNo='VISION-TEST-'+crypto.randomUUID();
  const saved=await run({Action:'SavePerson',Person:{PersonNo:personNo,Name:'协议模拟人员（非客户员工）',Kind:'Employee',ValidFrom:new Date(Date.now()-1000).toISOString(),ValidUntil:new Date(Date.now()+60000).toISOString(),ZoneIds:[]}});
  const person=saved.People.find(p=>p.PersonNo===personNo);assert.ok(person);cleanup.push(['mci_vision_person',person.Id]);
  const face={owner:user.Id,tenant:'iTdos',wallTimeMs:Date.now(),model:'opencv-sface-2021dec',consent:true,action:'EnrollFace',personId:person.Id,embedding:Array.from({length:128},(_,i)=>i===0?1:0)};
  await run({Action:'EnrollFace',...signed(face)});
  const matched=await run({Action:'MatchFaces',...signed({...face,action:'MatchFaces',faces:[{index:0,embedding:face.embedding}]})});
  assert.equal(matched.Matches[0].subjectId,person.Id);checks++;
  const people=await run({Action:'People'});assert.ok(people.People.every(p=>!('FaceCipher' in p)&&!('embedding' in p)));checks++;
  await run({Action:'ClearFace',Id:person.Id});
  const cleared=await run({Action:'MatchFaces',...signed({...face,action:'MatchFaces',faces:[{index:0,embedding:face.embedding}]})});assert.equal(cleared.Matches.length,0);checks++;
  console.log(JSON.stringify({passed:checks,kind:'MCP protocol simulation',modelAccuracyTest:false}));
 }finally{
  const errors=[];
  for(const [table,id] of cleanup.reverse())try{await client.call('microi_admin_table_data',{operation:'delete',tableName:table,id,confirmExecution:`DELETE:${table}:${id}`})}catch(e){errors.push(table+': '+e.message.slice(0,100))}
  client.close();if(errors.length)throw Error('验收记录清理未完成：'+errors.join(';'));
 }
})().catch(e=>{console.error(e.message);process.exitCode=1});
