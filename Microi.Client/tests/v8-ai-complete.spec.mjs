import test from 'node:test';
import assert from 'node:assert/strict';
import {createV8AI} from '../src/utils/v8-ai.js';

test('V8.AI exposes all existing media and exact-image runtime actions with fixed routes', async()=>{
  const calls=[];
  const ai=createV8AI({http:{Post:async p=>{calls.push(p);return {Code:2,Data:{TaskId:'original'}};}}});
  for(const name of ['GetMediaModels','GenerateMiniMaxImage','GetMiniMaxImageTask','RecoverMiniMaxImageTask','ProcessImage','ListModels']) {
    assert.equal(typeof ai[name],'function',name);
    await ai[name]({Action:'Chat',OsClient:'forged',ApiKey:'secret',Operation:'erase',TaskId:'original'});
    assert.equal(calls.at(-1).Url,'/apiengine/platform-ai-runtime');
    assert.equal(calls.at(-1).PostParam.Action,name);
    assert.equal(calls.at(-1).PostParam.OsClient,undefined);
    assert.equal(ai[name+'Async'],ai[name]);
  }
});

function streamAI(chunks) {
  return createV8AI({http:{},fetchAdapter:async()=>new Response(new ReadableStream({start(c){
    for(const chunk of chunks)c.enqueue(new TextEncoder().encode(chunk));c.close();
  }}),{headers:{'Content-Type':'text/event-stream'}})});
}
test('SSE handles split CRLF, real execution events and receipt without inventing success at EOF',async()=>{
  const events=[],text=[];
  const ai=streamAI(['event: message\r','\ndata: 你好\r','\n\r','\nevent: agent\ndata: {"State":"returned"}\n\nevent: receipt\ndata: {"CompletionStatus":"Completed"}\n\nevent: result\ndata: {"Answer":"你好"}\n\nevent: done\ndata: [DONE]\n\n']);
  const result=await ai.ChatStream({},x=>text.push(x),{onEvent:(event,data)=>events.push({event,data})});
  assert.deepEqual(text,['你好']);assert.equal(result.Code,1);
  assert.equal(result.DataAppend.CompletionStatus,'Completed');assert.ok(events.some(e=>e.event==='agent'));
  const partial=await streamAI(['event: message\ndata: partial\n\n']).ChatStream({},()=>{});
  assert.equal(partial.Code,0);assert.equal(partial.Data,'partial');
});
test('SSE errors stay failed even if an invalid later result arrives',async()=>{
  const r=await streamAI(['event: error\ndata: failed\n\nevent: result\ndata: {}\n\nevent: done\ndata: [DONE]\n\n']).ChatStream({},()=>{});
  assert.equal(r.Code,0);assert.equal(r.Msg,'failed');
});

test('SignalR uses the authenticated current host, consumes ordered events and closes its connection',async()=>{
  let endpoint,headers,method,payload,stopped=0,disposed=0;
  const connection={start:async()=>{},stop:async()=>{stopped++;},stream:(m,p)=>{
    method=m;payload=p;return {subscribe(observer){queueMicrotask(()=>{
      for(const item of [{event:'message',data:'你好'},{event:'receipt',data:'{"CompletionStatus":"Completed"}'},
        {event:'result',data:'{"Answer":"你好"}'},{event:'done',data:'[DONE]'}])observer.next(item);
      observer.complete();
    });return {dispose(){disposed++;}};}};
  }};
  const ai=createV8AI({getApiBase:()=> 'https://tenant.invalid/base',getPlatformContext:()=>({requestToken:'trusted',headers:{did:'test'}}),
    signalR:{HttpTransportType:{WebSockets:1},HubConnectionBuilder:class {withUrl(url,opts){endpoint=url;headers=opts;return this;}build(){return connection;}}}});
  const chunks=[];const result=await ai.ChatSignalR({OsClient:'forged',ApiKey:'secret',UserChatMsg:'Hi'},x=>chunks.push(x));
  assert.equal(endpoint,'https://tenant.invalid/base/api-engine-realtime');assert.equal(headers.accessTokenFactory(),'trusted');
  assert.equal(headers.transport,1);
  assert.equal(headers.skipNegotiation,true);
  assert.equal(method,'ChatAIStream');assert.deepEqual(payload,{UserChatMsg:'Hi'});assert.deepEqual(chunks,['你好']);
  assert.equal(result.Code,1);assert.equal(result.DataAppend.CompletionStatus,'Completed');assert.equal(stopped,1);assert.equal(disposed,1);
});

test('AI 只允许在发起推理之前回退，订阅中断后不重放', async () => {
  const attempts = [];
  let streams = 0;
  class Builder {
    withUrl(url, options) {
      this.options = options;
      attempts.push(this);
      return this;
    }
    build() { return this; }
    async start() {
      if (this.options.skipNegotiation) throw new Error('Upgrade blocked');
    }
    stream() {
      streams++;
      return { subscribe(observer) { observer.error(new Error('Stream interrupted')); } };
    }
    async stop() { this.stopped = true; }
  }
  const ai = createV8AI({
    getApiBase: () => 'https://example.test',
    getPlatformContext: () => ({ requestToken: 'test' }),
    signalR: { HubConnectionBuilder: Builder, HttpTransportType: { WebSockets: 1 } }
  });
  await assert.rejects(ai.ChatSignalR({}, () => {}), /Stream interrupted/);
  assert.deepEqual(attempts.map(ws => ws.options.skipNegotiation), [true, undefined]);
  assert.equal(streams, 1);
  assert.ok(attempts.every(ws => ws.stopped));
});

test('AI 建连时取消请求，不协商、不订阅', async () => {
  const controller = new AbortController();
  let attempts = 0;
  class Builder {
    withUrl() { return this; }
    build() { return this; }
    async start() {
      attempts++;
      controller.abort();
      throw new Error('Cancelled');
    }
    async stop() {}
  }
  const ai = createV8AI({ signalR: { HubConnectionBuilder: Builder, HttpTransportType: { WebSockets: 1 } } });
  await assert.rejects(ai.ChatSignalR({}, () => {}, { signal: controller.signal }), /Cancel|abort/i);
  assert.equal(attempts, 1);
});

test('AI 兼容握手续签同一账号的凭据，换租户后终止连接', async () => {
  const attempts = [];
  let tenant = 'original';
  let token = 'before';
  class Builder {
    withUrl(url, options) { this.options = options; return this; }
    build() { return this; }
    async start() {
      attempts.push(this.options.accessTokenFactory());
      if (this.options.skipNegotiation) {
        token = 'renewed';
        throw new Error('Upgrade blocked');
      }
      tenant = 'another';
    }
    async stop() { this.stopped = true; }
  }
  const ai = createV8AI({
    signalR: { HubConnectionBuilder: Builder, HttpTransportType: { WebSockets: 1 } },
    getRealtimeIdentity: () => ({ osClient: tenant, userId: 'user' }),
    getPlatformContext: () => ({ requestToken: token })
  });
  await assert.rejects(ai.ChatSignalR({}, () => {}), /身份已变更/);
  assert.deepEqual(attempts, ['before', 'renewed']);
});
