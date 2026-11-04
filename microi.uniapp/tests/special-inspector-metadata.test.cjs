const fs=require('node:fs');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const {test}=require('node:test');
const manifest=require('../resources/xjy/special-task-owners/fields.json');

for(const table of ['Diy_Kehu','Diy_Dingdan']){
  const fields=manifest.fields.filter(f=>f.tableName===table);
  const person=fields.find(f=>f.name==='ZhuanxiangYSR');
  test(table+': 服务信息区包含两个可见字段和隐藏人员ID，SQL按当前商家筛选',()=>{
    assert.equal(fields.find(f=>f.name==='ZhuanxiangYSRDH').visible,1);
    assert.equal(fields.find(f=>f.name==='ZhuanxiangYSRID').visible,0);
    assert.equal(person.appVisible,1);assert.equal(person.config.DataSource,'Sql');
    assert.match(person.config.Sql,/TenantId='\$CurrentUser.TenantId\$'/);
    assert.equal(person.config.SelectLabel,'Name');assert.equal(person.config.SelectSaveField,'Name');
    const lower=table==='Diy_Kehu'?9700:4200,upper=table==='Diy_Kehu'?9800:4300;
    assert.ok(person.sort>lower&&person.sort<upper);
  });
  test(table+': 选择、清空、文本回显及设计模式的人员联动',()=>{
    const form={ZhuanxiangYSRID:'previous',ZhuanxiangYSRDH:'previous-phone'};
    const run=(ThisValue,LoadMode='View')=>new Function('V8',person.v8Code)({ThisValue,LoadMode,FormSet:(k,v)=>form[k]=v});
    run({Id:'new',Name:'专项验收人',Phone:'new-phone'});assert.equal(form.ZhuanxiangYSRID,'new');assert.equal(form.ZhuanxiangYSRDH,'new-phone');
    run('专项验收人');assert.equal(form.ZhuanxiangYSRID,'new');
    run({Id:'wrong'},'Design');assert.equal(form.ZhuanxiangYSRID,'new');
    run('');assert.equal(form.ZhuanxiangYSRID,'');assert.equal(form.ZhuanxiangYSRDH,'');
  });
}
test('PC 合同选择或清空客户时同步专项验收人员、ID和电话',()=>{
  const event=manifest.fields.find(f=>f.tableName==='Diy_Dingdan'&&f.name==='KehuMC').v8Code;
  const form={},run=row=>new Function('V8',event)({LoadMode:'View',ThisValue:row,FormSet:(k,v)=>form[k]=v});
  run({Id:'customer',ZhuanxiangYSR:'验收人',ZhuanxiangYSRID:'inspector',ZhuanxiangYSRDH:'phone'});
  assert.equal(form.ZhuanxiangYSR.Name,'验收人');assert.equal(form.ZhuanxiangYSRID,'inspector');assert.equal(form.ZhuanxiangYSRDH,'phone');
  run({});assert.equal(form.ZhuanxiangYSRID,'');assert.equal(form.ZhuanxiangYSRDH,'');
});
test('PC 从客户打开合同新增页补齐专项默认值，编辑与已有指定值不覆盖',async()=>{
  const full=fs.readFileSync(require.resolve('../resources/xjy/special-task-owners/Diy_Dingdan-InFormV8.js'),'utf8');
  const marker='// 客户详情及关联订单入口仅传客户 ID 时';
  const execute=Object.getPrototypeOf(async function(){}).constructor('V8',full.slice(full.indexOf(marker)));
  let reads=0;
  for(const mode of ['Add','Edit']){
    const form={KehuID:'customer'};
    await execute({LoadMode:'View',FormMode:mode,Form:form,FormSet:(k,v)=>form[k]=v,
      FormEngine:{GetFormData:async()=>{reads++;return {Code:1,Data:{ZhuanxiangYSR:'验收人',ZhuanxiangYSRID:'inspector',ZhuanxiangYSRDH:'phone'}};}}});
    assert.equal(form.ZhuanxiangYSRID,mode==='Add'?'inspector':undefined);
  }
  assert.equal(reads,1);
});

test('客户订单列表新增兼容 Insert 和空选择对象，优先使用父表当前专项值',async()=>{
  const full=fs.readFileSync(require.resolve('../resources/xjy/special-task-owners/Diy_Dingdan-InFormV8.js'),'utf8');
  const execute=Object.getPrototypeOf(async function(){}).constructor('V8',full.slice(full.indexOf('// 客户详情及关联订单入口仅传客户 ID 时')));
  for(const mode of ['Add','Insert']){
    let reads=0;
    const form={KehuID:'customer',ZhuanxiangYSR:{Id:'',Name:''}};
    const parent={Id:'customer',ZhuanxiangYSR:'当前客户验收人',ZhuanxiangYSRID:'current-inspector',ZhuanxiangYSRDH:'current-phone'};
    await execute({LoadMode:'View',FormMode:mode,Form:form,ParentForm:parent,FormSet:(k,v)=>form[k]=v,
      FormEngine:{GetFormData:async()=>{reads++;return {Code:1,Data:{ZhuanxiangYSRID:'old-inspector',ZhuanxiangYSR:'旧验收人',ZhuanxiangYSRDH:'old-phone'}};}}});
    assert.equal(form.ZhuanxiangYSRID,'current-inspector');
    assert.equal(form.ZhuanxiangYSR.Name,'当前客户验收人');
    assert.equal(form.ZhuanxiangYSRDH,'current-phone');assert.equal(reads,0);
  }
});
