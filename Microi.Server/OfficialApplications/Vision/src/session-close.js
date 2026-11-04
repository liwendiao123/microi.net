// 捕获不可变旧会话编号，迟到的关闭操作绝不能再读取或关闭新会话。
export function createSessionCloser(close,{delay=ms=>new Promise(resolve=>setTimeout(resolve,ms)),onError=()=>{}}={}){
  const pending=new Map(),completed=new Set();
  function request(session){
    if(typeof session!=='string'||!session)return Promise.resolve(false);
    if(completed.has(session))return Promise.resolve(true);
    if(pending.has(session))return pending.get(session);
    const work=(async()=>{
      for(let attempt=0;attempt<3;attempt++){
        try{await close(session);completed.add(session);if(completed.size>64)completed.delete(completed.values().next().value);return true;}
        catch(error){if(attempt===2){onError(session,error);return false;}await delay(250*(attempt+1));}
      }
      return false;
    })().finally(()=>pending.delete(session));
    pending.set(session,work);return work;
  }
  return {request,drain:()=>Promise.all([...pending.values()]),pending:()=>pending.size};
}
