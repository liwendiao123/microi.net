import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
const source=fs.readFileSync(new URL('../engines/platform-vision-monitor.entry.js',import.meta.url),'utf8')
function bootstrap(value,include=true){
 const SysConfig={ServerPrivateSettings:{'Vision.Edge.PublicBase':'https://old.example.com','Vision.Edge.SigningKey':'private-signing-secret'}}
 if(include)SysConfig.VisionEdgePublicBase=value
 return vm.runInNewContext('(function(){'+source+'})()', {V8:{Param:{Action:'Bootstrap'},CurrentUser:{Id:'tenant-user'},SysConfig,FormEngine:{GetTableData:()=>({Code:1,Data:[]})}}})
}
test('public system field wins and signing material never leaves Bootstrap',()=>{
 const result=bootstrap('https://vision.example.com')
 assert.equal(result.Code,1);assert.equal(result.Data.EdgePublicBase,'https://vision.example.com')
 assert.equal(result.Data.EdgeSignatureConfigured,true)
 assert(!JSON.stringify(result).includes('private-signing-secret'))
})
test('missing field reads legacy address, explicit empty clears it',()=>{
 assert.equal(bootstrap(null).Data.EdgePublicBase,'https://old.example.com')
 assert.equal(bootstrap(undefined,false).Data.EdgePublicBase,'https://old.example.com')
 assert.equal(bootstrap('').Data.EdgePublicBase,'')
})
