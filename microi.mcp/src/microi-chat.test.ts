import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { MicroiClient } from './microi-client.js';
import { createMcpServer } from './server.js';

test('microi_ai discovers all operations, gates inference and strips identity overrides',async()=>{
  const calls:unknown[]=[];
  const server=createMcpServer({runAiRuntime:async(action:string,payload:unknown)=>{
    calls.push({action,payload});return {Code:2,Data:{TaskId:'original'}};
  }} as unknown as MicroiClient,{osClient:'tenant-a',apiBaseUrl:'https://microi.test',label:'测试租户',codexMode:true});
  const client=new Client({name:'ai-runtime',version:'1.0'});
  const [a,b]=InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b),client.connect(a)]);
  const call=(params:unknown)=>client.callTool({name:'microi_codex',arguments:{action:'microi_ai',params}});
  try {
    const catalog=JSON.stringify(await call({action:'Capabilities'}));
    assert.match(catalog,/remove-watermark/);assert.match(catalog,/ChatSignalR/);
    await call({action:'GenerateMiniMaxImage',payload:{RequestId:'stable'}});assert.equal(calls.length,0);
    const result=await call({action:'GenerateMiniMaxImage',confirmExecution:'stable',payload:{RequestId:'stable',Operation:'erase',OsClient:'other',ApiKey:'secret',Action:'Chat'}});
    assert.equal(result.isError,undefined);
    assert.deepEqual(calls,[{action:'GenerateMiniMaxImage',payload:{RequestId:'stable',Operation:'erase'}}]);
    await call({action:'GetMiniMaxImageTask',payload:{TaskId:'original'}});assert.equal(calls.length,2);
  }finally{await client.close();await server.close();}
});

test('microi_chat forwards only the declared chat contract through the authenticated client', async () => {
  let captured: Record<string, unknown> | undefined;
  const fakeClient = {
    chat: async (input: Record<string, unknown>) => {
      captured = input;
      return { Code: 1, Data: '你好，我是 Microi.AI。', Msg: '' };
    },
  } as unknown as MicroiClient;
  const server = createMcpServer(fakeClient, {
    osClient: 'tenant-a',
    apiBaseUrl: 'https://microi.test',
    label: '测试租户',
    codexMode: true,
  });
  const client = new Client({ name: 'microi-chat-test', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  try {
    const result = await client.callTool({
      name: 'microi_codex',
      arguments: {
        action: 'microi_chat',
        params: {
          question: '你好',
          aiModel: 'model-a',
          reasoningEffort: 'low',
          OsClient: 'forged-tenant',
          ApiKey: 'forged-key',
          Endpoint: 'https://evil.example',
          Authorization: 'Bearer forged',
        },
      },
    }) as CallToolResult;

    assert.equal(result.isError, undefined);
    assert.equal(result.content[0]?.type === 'text' ? result.content[0].text : '', '你好，我是 Microi.AI。');
    assert.deepEqual(captured, {
      question: '你好',
      aiModel: 'model-a',
      reasoningEffort: 'low',
      systemPrompt: undefined,
      aiModelId: undefined,
      relayModel: undefined,
      conversationId: undefined,
      mode: undefined,
    });
  } finally {
    await client.close();
    await server.close();
  }
});

test('microi_ai local media confirms the committed BusinessId and forwards only identifiers',async()=>{
  const calls:unknown[]=[];
  const server=createMcpServer({runAiRuntime:async(action:string,payload:unknown)=>{
    calls.push({action,payload});return {Code:2,Data:{TaskId:'same-task'}};
  }} as unknown as MicroiClient,{osClient:'tenant-a',apiBaseUrl:'https://microi.test',label:'测试租户',codexMode:true});
  const client=new Client({name:'local-media',version:'1.0'});
  const [a,b]=InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b),client.connect(a)]);
  const call=(params:unknown)=>client.callTool({name:'microi_codex',arguments:{action:'microi_ai',params}});
  try {
    const capabilities=JSON.stringify(await call({action:'Capabilities'}));
    assert.match(capabilities,/GetLocalMediaModels/);
    assert.match(capabilities,/minimumServerVersion[^\d]*9\.0\.1/);
    await call({action:'QueueLocalMedia',payload:{BusinessId:'committed-business'},confirmExecution:'QueueLocalMedia'});
    await call({action:'QueueLocalMedia',payload:{},confirmExecution:''});
    assert.equal(calls.length,0);
    await call({action:'QueueLocalMedia',payload:{BusinessId:'committed-business',Endpoint:'http://evil',Workflow:{nodes:[]},OsClient:'forged',RequestId:'new'},confirmExecution:'committed-business'});
    await call({action:'GetLocalMediaTask',payload:{TaskId:'same-task',BusinessId:'forged',OwnerId:'other',Endpoint:'evil'}});
    await call({action:'GetLocalMediaModels',payload:{Graph:'forged',Token:'secret'}});
    assert.deepEqual(calls,[{action:'QueueLocalMedia',payload:{BusinessId:'committed-business'}},
      {action:'GetLocalMediaTask',payload:{TaskId:'same-task'}},{action:'GetLocalMediaModels',payload:{}}]);
  }finally{await client.close();await server.close();}
});

test('microi_ai uncertain local submission is not retried',async()=>{
  let calls=0;
  const server=createMcpServer({runAiRuntime:async()=>{calls++;throw new Error('network');}} as unknown as MicroiClient,
    {osClient:'tenant-a',apiBaseUrl:'https://microi.test',label:'测试租户',codexMode:true});
  const client=new Client({name:'local-media-unknown',version:'1.0'});
  const [a,b]=InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b),client.connect(a)]);
  try{
    const result=await client.callTool({name:'microi_codex',arguments:{action:'microi_ai',params:{
      action:'QueueLocalMedia',payload:{BusinessId:'committed-business'},confirmExecution:'committed-business'}}});
    assert.equal(result.isError,true);assert.match(JSON.stringify(result),/unknown/);assert.equal(calls,1);
  }finally{await client.close();await server.close();}
});

test('microi_chat reports license rejection as an MCP tool error', async () => {
  const fakeClient = {
    chat: async () => ({ Code: 0, Data: null, Msg: '需要有效的 Microi License。' }),
  } as unknown as MicroiClient;
  const server = createMcpServer(fakeClient, {
    osClient: 'tenant-a',
    apiBaseUrl: 'https://microi.test',
    label: '测试租户',
    codexMode: true,
  });
  const client = new Client({ name: 'microi-chat-test', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  try {
    const result = await client.callTool({
      name: 'microi_codex',
        arguments: { action: 'microi_chat', params: { question: '你好', aiModel: 'model-a' } },
    }) as CallToolResult;
    assert.equal(result.isError, true);
    assert.match(JSON.stringify(result.structuredContent), /Microi License/u);
  } finally {
    await client.close();
    await server.close();
  }
});
