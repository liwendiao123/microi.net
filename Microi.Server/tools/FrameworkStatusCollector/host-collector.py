"""可选宿主采集器：固定只读文件/空目录探针，固定NVML工具参数；无公网端口或业务凭据。"""
import datetime
import hashlib
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

OUTPUT=Path('/run/microi-status/host.snapshot.json')
MAX_BYTES=32768

def read_small(path,maximum=32768):
    try:
        with open(path,'r',encoding='utf-8') as f:
            value=f.read(maximum+1)
            return value if len(value)<=maximum else None
    except (OSError,UnicodeError):return None

def cpu_counters(raw):
    if not raw:return None
    for line in raw.splitlines():
        p=line.split()
        if not p or p[0]!='cpu':continue
        try:
            n=[int(x) for x in p[1:9]]
            if len(n)<8 or any(x<0 for x in n):return None
            # guest/guest_nice包含在user/nice内，不重复加；iowait和steal不是实际CPU执行。
            return sum(n),n[3],n[4],n[7]
        except ValueError:return None
    return None

def cpu_percent(previous,current):
    if previous is None or current is None:return None
    delta=[b-a for a,b in zip(previous,current)]
    if delta[0]<=0 or any(x<0 for x in delta):return None
    value=(delta[0]-sum(delta[1:]))*100/delta[0]
    return round(value,2) if math.isfinite(value) and 0<=value<=100 else None

def memory(raw):
    if not raw:return None,None
    values={}
    for line in raw.splitlines():
        p=line.replace(':',' ').split()
        if len(p)==3 and p[2]=='kB':
            try:values[p[0]]=int(p[1])*1024
            except ValueError:return None,None
    total,available=values.get('MemTotal'),values.get('MemAvailable')
    if total is None or available is None or total<=0 or total>9007199254740991 or available<0 or available>total:return None,None
    return total-available,total

def disk(probe):
    try:
        v=os.statvfs(probe);total=v.f_blocks*v.f_frsize;available=v.f_bavail*v.f_frsize
        return (available,total) if total>0 and 0<=available<=total else (None,None)
    except (OSError,AttributeError):return None,None

def gpu():
    try:
        result=subprocess.run(['nvidia-smi','--query-gpu=index,utilization.gpu,memory.used,memory.total,temperature.gpu','--format=csv,noheader,nounits'],capture_output=True,text=True,timeout=2,check=False)
        if result.returncode!=0 or len(result.stdout)>8192:return []
        rows=[]
        for line in result.stdout.splitlines():
            p=line.split(',')
            if len(p)!=5:return []
            try:index,util,used,total,temp=(int(x.strip()) for x in p)
            except ValueError:return []
            if not 0<=index<16 or not 0<=util<=100 or not 0<=used<=total or total<=0 or not 0<=temp<=150:return []
            rows.append((index,util,used*1024*1024,total*1024*1024,temp))
        if len(rows)>8 or len({r[0] for r in rows})!=len(rows):return []
        return rows
    except (OSError,subprocess.TimeoutExpired):return []

def metric(resource,id,label,unit,value,total,at,mount=None):
    return {'id':id,'label':label,'unit':unit,'value':value,'total':total,'status':'ok' if value is not None else 'unavailable','sourceScope':'host','resourceId':resource,'mountPoint':mount,'observedAtUtc':at if value is not None else None}

def sample(previous):
    at=datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='milliseconds').replace('+00:00','Z')
    boot=read_small('/host/boot_id',128)
    # 缺显式宿主文件时不造本容器/随机hostname作为宿主身份。
    if not boot or len(boot.strip())!=36:raise RuntimeError('HostIdentityMountMissing')
    resource='host-'+hashlib.sha256(boot.strip().encode()).hexdigest()[:16]
    current=cpu_counters(read_small('/host/proc/stat'))
    used,total=memory(read_small('/host/proc/meminfo'))
    available,capacity=disk('/probe/system');data_available,data_capacity=disk('/probe/data')
    ratio=lambda a,b:round(a*100/b,2) if a is not None and b is not None and b>0 else None
    metrics=[metric(resource,'cpu.usedPercent','CPU利用率','percent',cpu_percent(previous,current),None,at),
      metric(resource,'memory.usedPercent','内存已用','percent',ratio(used,total),total,at),metric(resource,'memory.usedBytes','内存用量','bytes',used,total,at),
      metric(resource,'disk.availablePercent','系统盘可用','percent',ratio(available,capacity),capacity,at,'/'),metric(resource,'disk.availableBytes','系统盘可用空间','bytes',available,capacity,at,'/'),
      metric(resource,'data.availablePercent','资料盘可用','percent',ratio(data_available,data_capacity),data_capacity,at,'/data'),metric(resource,'data.availableBytes','资料盘可用空间','bytes',data_available,data_capacity,at,'/data')]
    gpu_metrics=[]
    for index,util,vram,vram_total,temp in gpu():
        prefix='gpu.'+str(index)
        gpu_metrics.extend([metric(resource,prefix+'.usedPercent','GPU '+str(index)+' 利用率','percent',util,None,at),metric(resource,prefix+'.memory.usedBytes','GPU '+str(index)+' 显存','bytes',vram,vram_total,at),metric(resource,prefix+'.temperature','GPU '+str(index)+' 温度','celsius',temp,None,at)])
    # GPU未接入仍留出真实缺值项；不把缺驱动解释为0利用率。
    if not gpu_metrics:
        gpu_metrics=[metric(resource,'gpu.0.usedPercent','GPU 0 利用率','percent',None,None,at),metric(resource,'gpu.0.memory.usedBytes','GPU 0 显存','bytes',None,None,at),metric(resource,'gpu.0.temperature','GPU 0 温度','celsius',None,None,at)]
    metrics.extend(gpu_metrics)
    value={'schemaVersion':1,'resource':{'id':resource,'sourceScope':'host','label':'宿主机'},'observedAtUtc':at,'staleAfterMs':30000,'transport':'http','metrics':metrics,
      'sections':[{'id':'resources','label':'宿主资源','metricIds':[m['id'] for m in metrics[:7]]},{'id':'gpu','label':'GPU资源','metricIds':[m['id'] for m in gpu_metrics]}]}
    return value,current

def write_snapshot(value):
    raw=(json.dumps(value,ensure_ascii=False,separators=(',',':'))+'\n').encode('utf-8')
    if len(raw)>MAX_BYTES:raise RuntimeError('HostSnapshotBudgetExceeded')
    OUTPUT.parent.mkdir(mode=0o750,parents=True,exist_ok=True)
    # 只在已挂载自有volume内wx写临时文件；原子替换，不会暴露半个JSON。
    temporary=None
    try:
        # 每次独占新临时名；失败只清理本次已创建的文件，不清理未知旧文件。
        with tempfile.NamedTemporaryFile(mode='xb',prefix='host.snapshot.',suffix='.pending',dir=OUTPUT.parent,delete=False) as f:
            temporary=Path(f.name);os.chmod(temporary,0o640);f.write(raw);f.flush();os.fsync(f.fileno())
        os.replace(temporary,OUTPUT)
    finally:
        if temporary is not None and temporary.exists():temporary.unlink()

def main():
    previous=None
    while True:
        started=time.monotonic()
        try:
            value,previous=sample(previous);write_snapshot(value)
        except Exception:
            # 不打印文件/环境/命令输出；失败不刷新旧时间，API和UI会据此标记陈旧。
            print('HostTelemetrySampleUnavailable',file=sys.stderr,flush=True)
        if '--once' in sys.argv:return
        time.sleep(max(1,15-(time.monotonic()-started)))

if __name__=='__main__':main()
