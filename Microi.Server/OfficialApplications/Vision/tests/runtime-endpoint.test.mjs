import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {resolveRuntimeEndpoint as resolve} from '../src/runtime-endpoint.js'
const defaults=JSON.parse(fs.readFileSync(new URL('../.microi-micro-app.json',import.meta.url)))
test('standalone uses the actual committed deployment target, independent of a CDN or page query',()=>{
 assert.equal(resolve({defaults,location:{origin:'https://cdn.example',search:'?ApiBase=https://evil.example'}}).apiBase,defaults.apiBaseUrl)
 assert.equal(resolve({defaults}).osClient,defaults.osClient)
})
test('host and platform-injected runtime endpoints have explicit precedence',()=>{
 const injected={ApiBase:'https://install.example/api/',OsClient:'installed'},runtime={protocol:'microi.runtime-endpoint.v1',apiBase:'https://runtime.example',osClient:'runtime'}
 assert.deepEqual(resolve({defaults,injected}),{apiBase:'https://install.example/api',osClient:'installed'})
 assert.deepEqual(resolve({defaults,injected,runtime}),{apiBase:'https://runtime.example',osClient:'runtime'})
 assert.deepEqual(resolve({defaults,injected,runtime,host:{apiBase:'http://localhost:61501/',osClient:'local'}}),{apiBase:'http://localhost:61501',osClient:'local'})
 assert.deepEqual(resolve({defaults,runtime:{...runtime,protocol:'untrusted'}}),resolve({defaults}))
})
test('malformed explicit targets fail closed without sending credentials to a fallback',()=>{
 for(const apiBase of ['javascript:alert(1)','data:text/html,hello','https://name:secret@api.example','https://api.example?token=secret','https://api.example/#target','/relative','not a URL'])assert.equal(resolve({defaults,host:{apiBase}}).apiBase,'')
 for(const osClient of ['wrong tenant','tenant/path','tenant?x','x'.repeat(129)])assert.equal(resolve({defaults,injected:{OsClient:osClient}}).osClient,'')
})
