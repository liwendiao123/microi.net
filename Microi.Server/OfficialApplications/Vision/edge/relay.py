"""出站HTTPS中继。仅受限访问密钥兑换DiyToken，不开公网端口、不转发摄像头口令。"""
import asyncio,base64,ctypes,json,os,pathlib,time
import httpx

def unprotect(path):
    # CurrentUser DPAPI绑定安装用户；运行目录和源码都不持久化明文访问密钥或会话。
    if os.name!='nt':
        # Linux 只读容器 secret 挂载，由部署者的文件权限保护；不能把 Windows DPAPI 文件当明文读。
        if path.suffix=='.dpapi':raise RuntimeError('Windows DPAPI凭据不能在Linux解密，请挂载独立节点secret')
        value=path.read_text().strip()
        if not 32<=len(value)<=500 or '\n' in value or '\r' in value:raise RuntimeError('节点secret格式无效')
        return value
    from ctypes import wintypes
    class Blob(ctypes.Structure):_fields_=[('size',wintypes.DWORD),('data',ctypes.POINTER(ctypes.c_byte))]
    raw=base64.b64decode(path.read_text().strip(),validate=True);buf=ctypes.create_string_buffer(raw)
    source=Blob(len(raw),ctypes.cast(buf,ctypes.POINTER(ctypes.c_byte)));target=Blob()
    if not ctypes.windll.crypt32.CryptUnprotectData(ctypes.byref(source),None,None,None,None,0,ctypes.byref(target)):raise RuntimeError('节点凭据无法解密')
    try:return ctypes.string_at(target.data,target.size).decode('utf-8')
    finally:ctypes.windll.kernel32.LocalFree(target.data)

class Relay:
    def __init__(self,app,config):self.app=app;self.config=config;self.token='';self.pending=set();self.last_exchange=0
    async def call(self,client,action,**values):
        r=await client.post(self.config['api']+'/apiengine/platform-vision-edge-relay',headers={'authorization':'Bearer '+self.token,'osclient':self.config['tenant'],'did':'vision-edge-node','apiengine':'1'},json={'Action':action,**values})
        if r.headers.get('authorization'):self.token=r.headers['authorization'].removeprefix('Bearer ')
        data=r.json()
        if data.get('Code') in (1001,1002):self.token=''
        if data.get('Code')!=1:
            self.config['relay_last_error']='RelayRejected:'+action+':'+str(data.get('Code'))
            raise RuntimeError('节点中继调用未成功：'+action)
        return data.get('Data') or {}
    async def exchange(self,client):
        if time.monotonic()-self.last_exchange<30:raise RuntimeError('节点授权暂不可用')
        self.last_exchange=time.monotonic()
        credential=unprotect(pathlib.Path(self.config['relay_credential']))
        r=await client.post(self.config['api']+'/apiengine/platform-user-access-key',headers={'osclient':self.config['tenant'],'did':'vision-edge-node','apiengine':'1'},json={'Action':'Exchange','AccessKey':credential,'OsClient':self.config['tenant'],'Did':'vision-edge-node'})
        credential=None;data=r.json();value=data.get('Data') or {}
        self.token=r.headers.get('authorization','').removeprefix('Bearer ') or value.get('Token') or value.get('AccessToken') or value.get('token') or ''
        if data.get('Code')!=1 or not self.token:raise RuntimeError('受限节点凭据已失效')
        await self.call(client,'NodeRegister')
    async def execute(self,client,job):
        try:
            actor=job['Actor']
            async def trusted(scope,receive,send):
                # scope只在同进程ASGI调用中注入；普通HTTP头和正文不能伪造平台身份。
                scope['vision_relay_actor']=actor
                await self.app(scope,receive,send)
            transport=httpx.ASGITransport(app=trusted,raise_app_exceptions=False)
            async with httpx.AsyncClient(transport=transport,base_url='http://vision-internal',timeout=100) as internal:
                response=await internal.request(job['Method'],job['Path'],json=job.get('Payload') or {})
            content_type=response.headers.get('content-type','application/octet-stream')
            if len(response.content)>2900000:result={'Status':413,'Body':{'detail':'媒体片段超出中继上限，请降低网关码率'}}
            elif 'json' in content_type:result={'Status':response.status_code,'Body':response.json()}
            elif 'mpegurl' in content_type:result={'Status':response.status_code,'Body':response.text,'ContentType':content_type}
            else:result={'Status':response.status_code,'BodyBase64':base64.b64encode(response.content).decode(),'ContentType':content_type}
            await self.call(client,'NodeComplete',JobNo=job['JobNo'],ClaimNo=job['ClaimNo'],Response=result)
        except asyncio.CancelledError:raise
        except Exception:
            # 不记录请求正文、人员特征、媒体票据或服务器响应，失败由期限自动回收槽位。
            self.config['relay_last_error']='节点作业未完成'
    async def run(self):
        async with httpx.AsyncClient(timeout=40) as client:
            failures=0
            try:
                while True:
                    try:
                        if not self.token:await self.exchange(client)
                        result=await self.call(client,'NodeClaim');self.config['relay_online']=True;failures=0;self.config['relay_last_error']='';self.config['relay_last_online_ms']=int(time.time()*1000)
                        for job in result.get('Jobs',[]):
                            task=asyncio.create_task(self.execute(client,job));self.pending.add(task);task.add_done_callback(self.pending.discard)
                        await asyncio.sleep(.35 if result.get('Jobs') else .9)
                    except asyncio.CancelledError:raise
                    except Exception as error:
                        self.config['relay_online']=False;failures+=1
                        # 登录态被更新、网关返回异常或网络恢复后重新兑换；不能永远重试失效Token。
                        # 仅保存异常类型，不把服务器响应、请求正文和凭据放入诊断。
                        if not self.config.get('relay_last_error'):self.config['relay_last_error']=type(error).__name__
                        if failures>=3:self.token=''
                        await asyncio.sleep(3)
            finally:
                for task in self.pending:task.cancel()
                await asyncio.gather(*self.pending,return_exceptions=True)
