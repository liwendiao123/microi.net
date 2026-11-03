import {test} from 'node:test';import assert from 'node:assert/strict';
import {normalizeEdgeBase as url,createEdgeRegistration} from '../src/edge-origin.js';
test('当前站点代理、精确环回和已登记HTTPS节点可用',()=>{
 assert.equal(url('/vision-edge','https://pc.example.com'),'https://pc.example.com/vision-edge');
 assert.equal(url('http://127.0.0.1:61502/','https://pc.example.com'),'http://127.0.0.1:61502');
 assert.equal(url('https://edge.example.com','https://pc.example.com','https://edge.example.com'),'https://edge.example.com');
});
test('Bootstrap登记清空或拒绝新值后，不能再向旧节点发送令牌',()=>{
 const r=createEdgeRegistration(),host='https://pc.example.com';
 for(const cleared of ['',null,undefined]){
  assert.equal(r.set('https://edge.example.com/vision/'),'https://edge.example.com/vision');
  assert.equal(r.resolve('https://edge.example.com/vision',host),'https://edge.example.com/vision');
  assert.equal(r.set(cleared),'');assert.throws(()=>r.resolve('https://edge.example.com',host));
 }
 for(const bad of ['/relative','http://edge.example.com','https://user:pass@edge.example.com','https://edge.example.com/?key=x','https://edge.example.com/#hash',{},42]){
  r.set('https://old.example.com');assert.throws(()=>r.set(bad));assert.throws(()=>r.resolve('https://old.example.com',host));
 }
 assert.throws(()=>r.resolve('',host));
});
test('未登记节点不能接收DiyToken，伪装localhost也不能通过',()=>{
 for(const value of ['https://elsewhere.example/','https://127.0.0.1.evil.example/','http://10.0.0.2:61502','file:///private','https://admin:secret@pc.example.com','https://pc.example.com/?token=secret','https://pc.example.com/#fragment'])assert.throws(()=>url(value,'https://pc.example.com'));
});
