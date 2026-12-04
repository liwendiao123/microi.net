import fs from 'node:fs'
import vm from 'node:vm'
import assert from 'node:assert/strict'
import test from 'node:test'
const pkg=JSON.parse(fs.readFileSync(new URL('./app.microi.saas-engine.json',import.meta.url),'utf8'))
const code=pkg.SysApiEngines.find(e=>e.ApiEngineKey==='admin_create_empty_saas_tenant').ApiV8Code
function run(address,overrides={}) {
  let provisions=0,bindings=0
  const { ingress, ...input } = overrides
  const param={TenantKey:'address_check',SystemName:'访问入口检查',AdminPassword:'local-only-password',DomainName:address,RuntimeApiBase:'http://192.168.1.10:61601',RuntimeWebBase:'http://192.168.1.10:8080',ValidateOnly:true,...input}
  const V8={Param:param,CurrentUser:{Id:'local',Level:9999},Method:{ProvisionAdminTenant:()=>{provisions++;return{Code:1,Data:{OsClient:param.TenantKey,DomainName:address,FrontendIngress:ingress}}}},EncryptHelper:{DESEncode:()=>'<test-cipher>'},ApiEngine:{Run:()=>{bindings++;return{Code:0}}}}
  return {result:vm.runInNewContext('(function(){'+code+'})()', {V8}),counts:()=>({provisions,bindings})}
}
test('官方 SaaS 地址字段使用统一名称',()=>{
  const field=pkg.DiyFields.find(f=>f.Id==='8cbb612e-4ee2-432b-aef9-a530564a9c71')
  assert.equal(field.Label,'租户访问地址/域名/Url')
})
test('接口参数预检兼容 IP 两个端口、域名和 HTTP URL，且没有开库副作用',()=>{
  for(const address of ['', 'customer.example.com','192.168.1.10:8081','192.168.1.10:8082','http://192.168.1.10:8081/v2']){
    const {result,counts}=run(address);assert.equal(result.Code,1,address);assert.equal(result.Data.DomainName,address)
    assert.deepEqual(counts(),{provisions:0,bindings:0})
  }
})
test('错误端口、中文占位、凭据和非HTTP协议在开库前拒绝',()=>{
  for(const address of ['192.168.1.10:手动指定端口号','192.168.1.10:0','192.168.1.10:65536','https://a:b@example.com','javascript:alert(1)']){
    const {result,counts}=run(address);assert.equal(result.Code,0,address);assert.deepEqual(counts(),{provisions:0,bindings:0})
  }
})
test('真实编排保留 IP/端口，不为客户 IP 执行 ESA 域名绑定',()=>{
  const {result,counts}=run('http://192.168.1.10:8081/v2',{ValidateOnly:false})
  assert.equal(result.Code,1);assert.equal(result.Data.BareDomainUrl,'http://192.168.1.10:8081/v2')
  assert.equal(result.Data.DomainBindingStatus,'PendingGatewayConfiguration')
  assert.deepEqual(counts(),{provisions:1,bindings:0})
})
test('受管面板回执保留任务编号，但不把排队当作地址已验证', () => {
  for (const address of ['tenant.example.test', '192.168.1.10:8081']) {
    const { result, counts } = run(address, {
      ValidateOnly: false, ingress: { Status: 'Queued', OperationId: 'pending-123' }
    })
    assert.equal(result.Code, 1)
    assert.equal(result.Data.DomainBindingStatus, 'GatewayOperationSubmitted')
    assert.equal(result.Data.BareDomainReady, false)
    assert.equal(result.Data.FrontendIngressOperationId, 'pending-123')
    assert.deepEqual(counts(), { provisions: 1, bindings: 0 })
  }
})
