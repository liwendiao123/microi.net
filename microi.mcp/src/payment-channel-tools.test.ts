import assert from 'node:assert/strict';
import test from 'node:test';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import type {CallToolResult} from '@modelcontextprotocol/sdk/types.js';
import type {MicroiClient} from './microi-client.js';
import {registerPaymentChannelTools} from './payment-channel-tools.js';

test('payment metadata tool rejects secret input and returns a safe explicit projection',async()=>{
  const calls:Array<{key:string;data:Record<string,unknown>}>=[];
  const backend={executeEngine:async(key:string,data:Record<string,unknown>)=>{calls.push({key,data});return {Code:1,Data:{ChannelKey:'wechat',Version:1,Fingerprint:'a'.repeat(64),HasMerchantPrivateKey:true,MerchantPrivateKeyPem:'fixture-secret',SecretCipher:'fixture-secret',WechatApiV3Key:'fixture-secret'}};}} as unknown as MicroiClient;
  const server=new McpServer({name:'payment-fixture',version:'1'});registerPaymentChannelTools(server,backend);
  const client=new Client({name:'payment-fixture-client',version:'1'});const [ct,st]=InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(st),client.connect(ct)]);
  const call=async(args:Record<string,unknown>)=>await client.callTool({name:'microi_manage_payment_channel',arguments:args}) as CallToolResult;
  try{
    const inspected=await call({action:'Inspect',channelKey:'wechat'});assert.notEqual(inspected.isError,true);
    assert.equal(calls[0].key,'platform-payment-channel-metadata');assert.deepEqual(calls[0].data,{Action:'Inspect',Metadata:{ChannelKey:'wechat'}});
    assert.doesNotMatch(JSON.stringify(inspected),/fixture-secret|SecretCipher|WechatApiV3Key|MerchantPrivateKeyPem/);
    const before=calls.length;
    const blocked=await call({action:'SaveMetadata',channelKey:'wechat',expectedVersion:0,metadata:{Provider:'WechatPay',MerchantId:'',AppId:'',BusinessEngineKey:'nz-recharge-payment-dispatch',Products:['NATIVE'],NotifyBase:'https://pay.example',PublicSiteBase:'https://portal.example',NewOrdersEnabled:false,MerchantPrivateKeyPem:'fixture-secret'},confirmExecution:'SAVE_PAYMENT_METADATA:wechat:0'});
    assert.equal(blocked.isError,true);assert.equal(calls.length,before);
    const noConfirmation=await call({action:'SaveMetadata',channelKey:'wechat',expectedVersion:0});assert.equal(noConfirmation.isError,true);assert.equal(calls.length,before);
    const saved=await call({action:'SaveMetadata',channelKey:'wechat',expectedVersion:0,metadata:{Provider:'WechatPay',MerchantId:'',AppId:'',BusinessEngineKey:'nz-recharge-payment-dispatch',Products:['NATIVE'],NotifyBase:'https://pay.example',PublicSiteBase:'https://portal.example',NewOrdersEnabled:false},confirmExecution:'SAVE_PAYMENT_METADATA:wechat:0'});
    assert.notEqual(saved.isError,true);assert.equal(calls.length,before+1);assert.doesNotMatch(JSON.stringify(calls.at(-1)),/PrivateKey|ApiV3|Token/);
  }finally{await client.close();await server.close();}
});
