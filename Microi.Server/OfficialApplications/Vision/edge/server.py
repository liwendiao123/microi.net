"""受信视觉边缘节点：只解码/推理/短期媒体，不决定考勤或员工权限。"""
import argparse, asyncio, base64, hashlib, hmac, json, math, os, pathlib, re, secrets, shutil, sqlite3, subprocess, time
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager, contextmanager
import cv2
import httpx
import numpy as np
import onnxruntime as ort
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse,Response,JSONResponse
import imageio_ffmpeg
from PIL import Image
from io import BytesIO
import rtdetr
import rfdetr
from behavior_jobs import BehaviorJobs,BehaviorJobError,MODEL_ALIAS,LIGHT_MODEL_ALIAS,registered_behavior_profile
from behavior_provider import OllamaRecoveryGate
from current_behavior import CurrentBehavior
from timeline_service import TimelineService
from timeline_faces import TimelineFaces
from face_locations import FaceLocations,FaceLocationError
from visible_faces import VisibleFaces,FACE_PIPELINE
from person_locations import PersonDetector,PersonLocations,RealtimePersonDetector
from fov_person import RealtimePersonDetector as FovPersonDetector, ALGORITHM as FOV_ALGORITHM, MODEL_ARTIFACTS as FOV_MODEL_ARTIFACTS
from speed_person import RealtimePersonDetector as FastPersonDetector
from realtime_profiles import FAST_ALGORITHM, FAST_GLOBAL_SHA, RECT_ALGORITHM, RECT_GLOBAL_SHA, HARDPOS_RECT_ALGORITHM, artifacts_for as realtime_artifacts_for, primary_for as realtime_primary_for
from tracking_service import TrackingService,PROTOCOL as TRACKING_PROTOCOL
from tracking import ALGORITHM as TRACKING_ALGORITHM
from tracking_batch import TrackingBatch,PROTOCOL as TRACKING_BATCH_PROTOCOL,MAX_FRAMES as TRACKING_BATCH_MAX_FRAMES
from identity_pool import IdentityPool
from public_trial import PublicTrialService, PublicTrialError
from realtime_frames import RealtimeFrames, RealtimeError, PROTOCOL as REALTIME_PROTOCOL, ALGORITHM as REALTIME_ALGORITHM, PRIVATE_GRANT_PROTOCOL, unique as realtime_unique
from builtin_models import optional_models,optional_model_path
from helmet_detector import HelmetDetector,PROTOCOL as HELMET_PROTOCOL,PROFILE as HELMET_PROFILE,MODEL_SHA256 as HELMET_MODEL_SHA
from helmet_candidates import HelmetCandidates,MAX_SOURCE_AGE_MS as HELMET_SOURCE_AGE,MAX_RESULT_AGE_MS as HELMET_RESULT_AGE
from file_frame_detector import FileFrameDetector, PIPELINE as FILE_FRAME_PIPELINE, PIPELINE_HASH as FILE_FRAME_PIPELINE_HASH, MODEL as FILE_FRAME_MODEL, MODEL_SHA256 as FILE_FRAME_MODEL_SHA
from file_frame_service import FileFrameService, PROTOCOL as FILE_FRAME_PROTOCOL
from timeline_jobs import TimelineError
from remote_media import MediaReadError
from urllib.parse import urlsplit

EXPECTED_YOLOX='c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063'
YOLOX_MODELS={EXPECTED_YOLOX:'yolox-s-coco-0.1.1rc0','7860ae79de6c89a3c1eb72ae9a2756c0ccfbe04b7791bb5880afabd97855a411':'yolox-l-coco-0.1.1rc0'}
FACE_HASHES={'face_detection_yunet_2023mar.onnx':'8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4','face_recognition_sface_2021dec.onnx':'0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79'}
MAX_UPLOAD=8*1024**3
POOL=ThreadPoolExecutor(max_workers=2, thread_name_prefix='vision-inference')
MEDIA_POOL=ThreadPoolExecutor(max_workers=2,thread_name_prefix='vision-transcode')
CONFIG={}
NODE_VERSION='1.12.3'
DETECTION_PIPELINE_VERSION='tile-small-v2'
SESSION=None
FACE_DETECTOR=None
FACE_RECOGNIZER=None
FACE_DETECTION_MODEL='opencv-yunet-2023mar+face-box-v1'
INFER_LOCK=asyncio.Lock()
REVIEW_LOCK=asyncio.Lock()
REVIEW_FRAMES={}
MEDIA_SEGMENTS={}
BEHAVIOR_JOBS=None
BEHAVIOR_PROVIDER_GATE=None
TIMELINE_SERVICE=None
FACE_LOCATIONS=None
PERSON_LOCATIONS=None
CURRENT_BEHAVIOR=None
FAST_FACE_DETECTOR=None
TRACKING_SERVICE=None
TRACKING_FACE_DETECTOR=None
TRACKING_BATCHES=None
IDENTITY_POOL=None
FILE_FRAME_SERVICE=None
FILE_FRAME_FACE_DETECTOR=None
HELMET_CANDIDATES=None
PUBLIC_TRIAL=None
PUBLIC_TRACKING_SERVICE=None
REALTIME_FRAMES=None
REALTIME_FACE_DETECTOR=None

@contextmanager
def db():
    conn=sqlite3.connect(CONFIG['data']/ 'media.sqlite',timeout=20)
    conn.row_factory=sqlite3.Row
    try:
        with conn:yield conn
    finally:conn.close()

def init_storage():
    CONFIG['data'].mkdir(parents=True,exist_ok=True)
    with db() as c:
        c.execute('CREATE TABLE IF NOT EXISTS media(id TEXT PRIMARY KEY, tenant TEXT, owner TEXT, name TEXT, status TEXT, error TEXT, created REAL, duration REAL, frames INTEGER, source TEXT)')
        c.execute('CREATE TABLE IF NOT EXISTS tickets(hash TEXT PRIMARY KEY, media TEXT, expires REAL)')
        c.execute('CREATE TABLE IF NOT EXISTS stream_tickets(hash TEXT PRIMARY KEY, stream TEXT, expires REAL)')
        # 硬中断只使正在处理的作业可诊断失败，不伪造转码完成；源文件保留供原记录重试。
        c.execute("UPDATE media SET status='Failed',error='节点重启，转码未完成' WHERE status IN ('Receiving','Processing')")

async def identity(request):
    actor=request.scope.get('vision_relay_actor')
    if actor:
        # 只接受同进程中继适配器注入的可信scope；互联网请求无法设置ASGI scope。
        request.state.user=actor
        return str(actor['Id'])
    token=request.headers.get('authorization','')
    if token.lower().startswith('bearer '):token=token[7:]
    tenant=request.headers.get('osclient','')
    if not token or tenant.lower()!=CONFIG['tenant'].lower(): raise HTTPException(401,'请使用当前租户有效登录态')
    # 只复用传输连接；每个请求仍向平台核验本次DiyToken，不缓存用户或权限。
    if IDENTITY_POOL is None:raise HTTPException(503,'平台身份校验尚未就绪')
    try:r=await IDENTITY_POOL.request(headers={'Authorization':'Bearer '+token,'osclient':CONFIG['tenant'],'apiengine':'1'})
    except ValueError:raise HTTPException(401,'平台会话格式无效') from None
    except httpx.HTTPError:raise HTTPException(503,'平台身份校验暂不可用，请稍后重试') from None
    if r.status_code in (401,403):raise HTTPException(r.status_code,'平台会话已失效或无权访问')
    if r.status_code!=200:raise HTTPException(503,'平台身份校验暂不可用，请稍后重试')
    try:
        body=r.json()
        if not isinstance(body,dict):raise ValueError()
        user=body.get('Data') or {}
        if not isinstance(user,dict):raise ValueError()
        if isinstance(user.get('CurrentUser'),dict): user=user['CurrentUser']
        if type(body.get('Code')) is not int or body['Code']!=1 or not user.get('Id'): raise ValueError()
    except (ValueError,TypeError): raise HTTPException(401,'平台会话已失效')
    request.state.user=user
    if r.headers.get('authorization'):request.state.renewed_token=r.headers['authorization']
    return str(user['Id'])

def admin(request):
    try:return float(getattr(request.state,'user',{}).get('Level',0) or 0)>=9999
    except (TypeError,ValueError):return False

def permitted_stream(stream,request):
    user=getattr(request.state,'user',{});roles=set(re.findall(r'[A-Za-z0-9_-]+',str(user.get('RoleIds',''))))
    # 默认仅管理员可读取工厂共用监控，显式用户/角色仍沿用DiyToken身份目录。
    return admin(request) or str(user.get('Id','')) in stream.get('allowedUserIds',[]) or bool(roles.intersection(stream.get('allowedRoleIds',[])))

def owned(asset_id,owner):
    with db() as c: row=c.execute('SELECT * FROM media WHERE id=? AND tenant=? AND owner=?',(asset_id,CONFIG['tenant'],owner)).fetchone()
    if not row: raise HTTPException(404,'当前用户没有该媒体')
    return dict(row)

async def readable_media(asset_id,owner,request):
    """共享仅限平台管理员登记的示例读取；写入/删除继续调用 owned。"""
    with db() as c:row=c.execute('SELECT * FROM media WHERE id=? AND tenant=?',(asset_id,CONFIG['tenant'])).fetchone()
    if not row:raise HTTPException(404,'当前用户没有该媒体')
    if row['owner']==owner:return dict(row)
    if row['status']!='Ready':raise HTTPException(404,'当前用户没有该媒体')
    actor=request.scope.get('vision_relay_actor')
    allowed=[]
    if actor:
        # 只读取平台中继生成的同进程 scope；同名 HTTP 头/正文毫无授权作用。
        if str(actor.get('Id',''))==owner:allowed=actor.get('ReadOnlyExampleAssetIds',[])
    else:
        token=request.headers.get('authorization','')
        if token:
            try:
                async with httpx.AsyncClient(timeout=10) as client:
                    response=await client.post(CONFIG['api']+'/apiengine/platform-vision-runtime',
                        headers={'authorization':token,'osclient':CONFIG['tenant'],'apiengine':'1'},json={'Action':'CaptureSettings'})
                if response.status_code==200 and len(response.content)<=65536:
                    result=response.json();examples=(result.get('Data') or {}).get('ExampleVideos',[])
                    if result.get('Code')==1 and isinstance(examples,list) and len(examples)<=20:
                        allowed=[item.get('id') if isinstance(item,dict) else None for item in examples]
            except (httpx.HTTPError,ValueError,TypeError,AttributeError):pass
    if not isinstance(allowed,list) or len(allowed)>20 or any(not isinstance(value,str) or not re.fullmatch(r'[a-f0-9]{32}',value) for value in allowed) or asset_id not in allowed:
        raise HTTPException(404,'当前用户没有该媒体')
    return dict(row)

def load_model():
    global SESSION,FACE_DETECTOR,FACE_RECOGNIZER,FAST_FACE_DETECTOR
    # 与NAS逐模型基准一致；快脸线程不让OpenCV再隐式展开一组宿主CPU线程。
    cv2.setNumThreads(1)
    model=CONFIG['model']
    with model.open('rb') as weight:digest=hashlib.file_digest(weight,'sha256').hexdigest()
    known={**YOLOX_MODELS,rtdetr.MODEL_SHA256:rtdetr.MODEL_KEY,rfdetr.MODEL_SHA256:rfdetr.MODEL_KEY}
    if digest not in known:raise RuntimeError('检测权重SHA-256不匹配')
    CONFIG['detector_key']=known[digest]
    opts=ort.SessionOptions();opts.intra_op_num_threads=4
    available=ort.get_available_providers();requested=CONFIG.get('provider','auto')
    if requested=='cuda' and hasattr(ort,'preload_dlls'):ort.preload_dlls(directory='')
    provider={'directml':'DmlExecutionProvider','cuda':'CUDAExecutionProvider','cpu':'CPUExecutionProvider'}.get(requested)
    if provider and provider not in available:raise RuntimeError('指定推理提供程序尚未安装：'+requested)
    provider=provider or next((p for p in ('DmlExecutionProvider','CUDAExecutionProvider','CPUExecutionProvider') if p in available))
    if provider=='DmlExecutionProvider':opts.enable_mem_pattern=False;opts.execution_mode=ort.ExecutionMode.ORT_SEQUENTIAL
    SESSION=ort.InferenceSession(str(model),sess_options=opts,providers=list(dict.fromkeys([provider,'CPUExecutionProvider'])))
    CONFIG['active_providers']=SESSION.get_providers()
    if provider not in CONFIG['active_providers']:raise RuntimeError('指定加速程序初始化失败，不能静默退回CPU冒充GPU运行')
    face_root=CONFIG.get('face_models')
    if face_root:
        for name,digest in FACE_HASHES.items():
            with (face_root/name).open('rb') as weight:
                if hashlib.file_digest(weight,'sha256').hexdigest()!=digest:raise RuntimeError('人脸模型SHA-256不匹配')
        FACE_DETECTOR=cv2.FaceDetectorYN.create(str(face_root/'face_detection_yunet_2023mar.onnx'),'',(320,320),.9,.3,100)
        # 快定位使用独立实例，不能并发更改身份提取器的输入大小。
        FAST_FACE_DETECTOR=cv2.FaceDetectorYN.create(str(face_root/'face_detection_yunet_2023mar.onnx'),'',(640,640),.9,.3,100)
        FACE_RECOGNIZER=cv2.FaceRecognizerSF.create(str(face_root/'face_recognition_sface_2021dec.onnx'),'')

def extract_faces(encoded,detections=None,include_crops=False):
    if FACE_DETECTOR is None or FACE_RECOGNIZER is None:raise ValueError('尚未安装人脸模型')
    image=decode_image(encoded)
    if image is None:raise ValueError('无效图片')
    h,w=image.shape[:2];regions=[(0,0,w,h,0)] if detections is None else []
    if detections is not None:
        for index,d in enumerate(detections):
            if d['label']!='person':continue
            # 近景仅露脸时不能再把真实脸框截成上半张；身份提取仍须单独授权与80px质量门槛。
            b=d.get('faceBox') or d['box']
            if d.get('faceBox'):
                x=max(0,int((b['x']-b['w']*.15)*w));y=max(0,int((b['y']-b['h']*.15)*h))
                right=min(w,int((b['x']+b['w']*1.15)*w));bottom=min(h,int((b['y']+b['h']*1.15)*h));rw=right-x;rh=bottom-y
            else:
                x=max(0,int(b['x']*w));y=max(0,int(b['y']*h));rw=min(w-x,int(b['w']*w));rh=min(h-y,int(b['h']*h*.55))
            if min(rw,rh)>=80:regions.append((x,y,rw,rh,index))
    faces=[]
    FACE_DETECTOR.setInputSize((320,320))
    for x,y,rw,rh,index in regions[:30]:
        crop=image[y:y+rh,x:x+rw];scale=min(320/rw,320/rh);small=np.zeros((320,320,3),np.uint8);small[:int(rh*scale),:int(rw*scale)]=cv2.resize(crop,(int(rw*scale),int(rh*scale)))
        _,found=FACE_DETECTOR.detect(small)
        if found is None:continue
        for face in sorted(found,key=lambda row:float(row[-1]),reverse=True):
            if len(face)<15 or not np.isfinite(face[:15]).all() or not .9<=float(face[14])<=1:continue
            face=face.copy();face[:14]/=scale
            if face[2]<80 or face[3]<80:continue
            left=max(0.,float(face[0]));top=max(0.,float(face[1]));right=min(float(rw),float(face[0]+face[2]));bottom=min(float(rh),float(face[1]+face[3]))
            if min(right-left,bottom-top)<80 or (right-left)*(bottom-top)<.8*float(face[2]*face[3]):continue
            face_box={'x':(x+left)/w,'y':(y+top)/h,'w':(right-left)/w,'h':(bottom-top)/h}
            target=detections[index].get('faceBox') if detections is not None else None
            if target:
                overlap=max(0,min(face_box['x']+face_box['w'],target['x']+target['w'])-max(face_box['x'],target['x']))*max(0,min(face_box['y']+face_box['h'],target['y']+target['h'])-max(face_box['y'],target['y']))
                if overlap/max(face_box['w']*face_box['h'],target['w']*target['h'])<.5:continue
            # 不用放大后的尺寸冒充原始细节；模糊/低分辨率样本不生成身份模板。
            aligned=FACE_RECOGNIZER.alignCrop(crop,face)
            sharpness=float(cv2.Laplacian(cv2.cvtColor(aligned,cv2.COLOR_BGR2GRAY),cv2.CV_64F).var())
            if not math.isfinite(sharpness) or sharpness<40:continue
            feature=FACE_RECOGNIZER.feature(aligned).reshape(-1).astype(float);norm=np.linalg.norm(feature)
            if feature.size!=128 or not np.isfinite(norm) or norm<1e-6:continue
            item={'index':index,'embedding':(feature/norm).tolist()}
            if include_crops:
                # 仅受限 CaptureFaces 私有动作取走对齐小图，普通定位/身份匹配均不输出图像。
                if aligned.shape[:2]!=(112,112):continue
                ok,jpeg=cv2.imencode('.jpg',aligned,[cv2.IMWRITE_JPEG_QUALITY,85])
                if not ok or len(jpeg)>16384:continue
                item.update(cropBase64=base64.b64encode(jpeg).decode(),faceBox=face_box,quality={'faceScore':round(float(face[14]),5),'sharpness':round(sharpness,3),'width':round(right-left,2),'height':round(bottom-top,2)})
            faces.append(item)
            if include_crops and len(faces)>=8:return faces
            if detections is not None:break
    return faces


def detect_visible_faces(image,detector=None):
    """仅返回当帧脸位置；不生成特征、不匹配身份，也不保存原始人脸。"""
    detector=detector if detector is not None else FACE_DETECTOR
    if detector is None:return []
    height,width=image.shape[:2];scale=min(1.,640/width,640/height)
    scaled_width=max(1,round(width*scale));scaled_height=max(1,round(height*scale))
    # 有界、保比例的CPU检测与人体模型独立，正面近景不再依赖先检出全身。
    canvas=np.zeros((640,640,3),np.uint8)
    canvas[:scaled_height,:scaled_width]=cv2.resize(image,(scaled_width,scaled_height))
    detector.setInputSize((640,640))
    _,found=detector.detect(canvas)
    faces=[]
    if found is None:return faces
    for row in found[:30]:
        if len(row)<15 or not np.isfinite(row[:15]).all():continue
        x,y,bw,bh=map(float,row[:4]);score=float(row[14])
        if score<.9 or score>1 or bw<=0 or bh<=0:continue
        left=max(0.,x);top=max(0.,y);right=min(float(scaled_width),x+bw);bottom=min(float(scaled_height),y+bh)
        # 排除落在补边/画面外的框；小脸可定位，不能因此降低身份模板的质量门槛。
        if right<=left or bottom<=top or (right-left)*(bottom-top)<.8*bw*bh:continue
        if min((right-left)/scale,(bottom-top)/scale)<20:continue
        faces.append({'box':{'x':left/scaled_width,'y':top/scaled_height,'w':(right-left)/scaled_width,'h':(bottom-top)/scaled_height},'score':round(score,5)})
    return faces


def attach_visible_faces(detections,faces):
    """一张脸只关联一个人体；脸独立存在时保留真实脸框，不推测全身或员工身份。"""
    people=[d for d in detections if d['label']=='person']
    for person in people:person['evidenceKind']='body'
    used=set()
    for face in sorted(faces,key=lambda item:item['score'],reverse=True):
        box=face['box'];area=box['w']*box['h'];cx=box['x']+box['w']/2;cy=box['y']+box['h']/2
        candidates=[]
        for index,person in enumerate(people):
            if index in used:continue
            body=person['box']
            overlap=max(0,min(box['x']+box['w'],body['x']+body['w'])-max(box['x'],body['x']))*max(0,min(box['y']+box['h'],body['y']+body['h'])-max(box['y'],body['y']))
            if overlap/area<.75 or not body['x']<=cx<=body['x']+body['w'] or not body['y']<=cy<=body['y']+body['h']*.75:continue
            # 多人重叠时优先选择包住该脸的更贴合人体，避免把同一脸重复计入所有人体。
            fit=overlap/area+area/max(area,body['w']*body['h'])*.05
            candidates.append((fit,index,person))
        if candidates:
            _,index,person=max(candidates,key=lambda item:item[0]);used.add(index)
            person.update(faceBox=dict(box),faceScore=face['score'],evidenceKind='body-face')
        else:
            detections.append({'label':'person','score':face['score'],'box':dict(box),'faceBox':dict(box),'faceScore':face['score'],'evidenceKind':'face','helmet':None,'phoneUse':None,'photographing':None,'behaviorScore':None,'identityQuality':'Unknown'})
    return detections

class CaptureArchiveUnavailable(Exception):
    """Only the trusted archive runtime may attest an operational failure."""


def validate_capture_receipt(data):
    # 直连回执只能提供最小图库关联，不能恢复中继专用的私有动作出口。
    if not isinstance(data,dict) or '__backend' in data:raise HTTPException(502,'人脸归档回执格式无效')
    added=data.get('samplesAdded',0);matches=data.get('Matches',[])
    if type(added)!=int or not 0<=added<=1 or not isinstance(matches,list) or len(matches)>8:raise HTTPException(502,'人脸归档回执格式无效')
    seen=set()
    for person in matches:
        if not isinstance(person,dict) or type(person.get('index'))!=int or not 0<=person['index']<=99 or person['index'] in seen:raise HTTPException(502,'人脸归档匹配索引无效')
        if any(not isinstance(person.get(key),str) or not 0<len(person[key])<=limit for key,limit in (('gallerySubjectId',100),('gallerySubjectName',200))):raise HTTPException(502,'人脸归档匹配字段无效')
        seen.add(person['index'])
    return added,matches


async def signed_backend(request,payload):
    payload.update(owner=await identity(request),tenant=CONFIG['tenant'],wallTimeMs=round(time.time()*1000),model='opencv-sface-2021dec')
    observation=json.dumps(payload,ensure_ascii=False,separators=(',',':'));signature=base64.b64encode(hmac.new(CONFIG['signing_key'].encode(),observation.encode(),hashlib.sha256).digest()).decode()
    if request.scope.get('vision_relay_actor'):
        return {'__backend':{'Action':payload['action'],'Observation':observation,'Signature':signature}}
    return await direct_backend(payload,observation,signature,request.headers['authorization'])


async def timeline_backend(owner,context,payload):
    # 时间轴已通过固定API签发的Grant核验授权；私有模板仅送同一租户现有原子，不转经浏览器。
    payload.update(owner=owner,tenant=CONFIG['tenant'],wallTimeMs=round(time.time()*1000),model='opencv-sface-2021dec')
    raw=json.dumps(payload,ensure_ascii=False,separators=(',',':'),allow_nan=False)
    signature=base64.b64encode(hmac.new(CONFIG['signing_key'].encode(),raw.encode(),hashlib.sha256).digest()).decode()
    return await direct_backend(payload,raw,signature,context['authorization'])


async def direct_backend(payload,observation,signature,authorization):
    engine='platform-vision-runtime' if payload['action']=='CaptureFaces' else 'platform-vision-monitor'
    async with httpx.AsyncClient(timeout=30,follow_redirects=False,trust_env=False) as client:
        r=await client.post(CONFIG['api']+'/apiengine/'+engine,headers={'Authorization':authorization,'osclient':CONFIG['tenant'],'apiengine':'1'},json={'Action':payload['action'],'Observation':observation,'Signature':signature})
    if payload['action']=='CaptureFaces':
        # 身份/签名/协议错误不能被归档容错吞掉。旧接口没有结构化分类时保持拒绝。
        if r.status_code in (401,403):raise HTTPException(r.status_code,'人脸归档身份或权限校验失败')
        if r.status_code!=200:raise HTTPException(502,'人脸归档服务未返回可信回执')
        try:body=r.json()
        except ValueError:raise HTTPException(502,'人脸归档回执格式无效') from None
        if not isinstance(body,dict):raise HTTPException(502,'人脸归档回执格式无效')
        if type(body.get('Code'))!=int:raise HTTPException(502,'人脸归档回执格式无效')
        if body.get('Code') in (1001,1002):raise HTTPException(401 if body['Code']==1001 else 403,'人脸归档身份或权限校验失败')
        if body.get('Code')!=1:
            append=body.get('DataAppend');failure=append.get('CaptureFailure') if isinstance(append,dict) else None
            if body.get('Code')==0 and isinstance(failure,dict) and failure.get('Protocol')=='VisionCaptureFailure/1' and failure.get('Kind')=='Operational':
                raise CaptureArchiveUnavailable()
            raise HTTPException(400,'人脸归档授权、签名或请求校验失败')
        validate_capture_receipt(body.get('Data'))
    else:
        body=r.json()
        if body.get('Code')!=1:raise HTTPException(400,body.get('Msg','人脸模板服务失败'))
    return body.get('Data') or {}

def decode_image(encoded):
    if not isinstance(encoded,str) or len(encoded)>12*1024**2: raise ValueError('图片编码超限')
    raw=base64.b64decode(encoded,validate=True)
    try:
        with Image.open(BytesIO(raw)) as header:
            if header.width*header.height>32*1024**2 or max(header.size)>8192:raise ValueError('图片像素超限')
    except (OSError,Image.DecompressionBombError) as e:raise ValueError('图片格式或像素无效') from e
    image=cv2.imdecode(np.frombuffer(raw,np.uint8),cv2.IMREAD_COLOR)
    if image is None or image.size>32*1024**2: raise ValueError('无效或超大图像')
    return image

def detection_model():
    # 权重名仍用于选择适配器；签名/验收身份必须包含后处理版本，旧精度报告不能继承新算法。
    detector=CONFIG.get('detector_key')
    return detector+'+'+DETECTION_PIPELINE_VERSION if detector else None

def tile_detection_is_complete(detection,x,y,size,width,height):
    """分块只补充小目标；切在内部接缝上的半个人不能再作为独立人数。"""
    box=detection['box']
    # 全帧已保留近景大目标。分块会把同一个人切成低 IoU 的左右两半，普通 NMS 无法去重；
    # 限制补充目标在原图的长边不超过 20%，不通过提高置信度阈值掩盖重复框。
    if detection['label']=='person' and max(box['w']*size/width,box['h']*size/height)>.20:
        return False
    # 仅检查人为裁出来的内部边界；原始画面边缘上的人员仍由正常检测/局部肢体规则处理。
    margin=max(2/size,.01)
    return not ((x>0 and box['x']<=margin) or
                (y>0 and box['y']<=margin) or
                (x+size<width and box['x']+box['w']>=1-margin) or
                (y+size<height and box['y']+box['h']>=1-margin))

def infer_image_steps(encoded):
    """逐步执行同一帧计划；调用方必须在同一共享锁内由工作线程推进。"""
    image=decode_image(encoded);h,w=image.shape[:2]
    yield None  # 解码也在池中执行，不能在事件循环上做大图解码。
    result=infer_pixels(image)
    yield None
    # 车间宽景中的人物只占几十像素；重叠分块保留小目标细节，再在原图坐标统一NMS。
    if w>=1280:
        size=min(960,h,w)
        xs=sorted(set([0,max(0,(w-size)//2),max(0,w-size)]));ys=sorted(set([0,max(0,h-size)]))
        for y in ys:
            for x in xs:
                tile=infer_pixels(image[y:y+size,x:x+size])
                for detection in tile['detections']:
                    if not tile_detection_is_complete(detection,x,y,size,w,h):continue
                    box=detection['box'];box.update(x=(x+box['x']*size)/w,y=(y+box['y']*size)/h,w=box['w']*size/w,h=box['h']*size/h)
                    result['detections'].append(detection)
                yield None  # 本次原生推理完成后才交锁，不改变分块顺序或合并输入。
    merged=[]
    for label in ('person','cell phone'):
        group=[d for d in result['detections'] if d['label']==label]
        boxes=[[d['box'][k] for k in ('x','y','w','h')] for d in group]
        threshold=.5 if label=='person' and (CONFIG.get('detector_key','').startswith('yolox-l') or CONFIG.get('detector_key') in (rtdetr.MODEL_KEY,rfdetr.MODEL_KEY)) else .35
        keep=cv2.dnn.NMSBoxes(boxes,[d['score'] for d in group],threshold,.45) if group else []
        merged.extend(group[int(i)] for i in np.array(keep).reshape(-1))
    gray=cv2.cvtColor(image,cv2.COLOR_BGR2GRAY);usable=float(gray.std())>2 and cv2.Laplacian(gray,cv2.CV_32F).var()>3
    faces=detect_visible_faces(image) if usable else []
    attach_visible_faces(merged,faces)
    partial=[d for d in merged if d['label']=='person' and not d.get('faceBox') and rtdetr.partial_body(d['box'],w,h)]
    merged=[d for d in merged if d not in partial]
    # 近镜头局部肢体不等于一个已确认人员，也不能当“无人”计一次离岗。
    valid=bool(usable and not partial)
    result.update(detections=merged if usable else [],width=w,height=h,tiled=w>=1280,valid=valid,quality='PartialBody' if usable and partial else 'Usable' if usable else 'Unusable',model=detection_model(),nodeVersion=NODE_VERSION,faceModel=FACE_DETECTION_MODEL if FACE_DETECTOR is not None else None)
    return result

def infer_image(encoded):
    # 同步调用者仍在原有整帧锁内跑完相同计划；不更换任何输入、阈值或模型。
    steps=infer_image_steps(encoded)
    try:
        while True:next(steps)
    except StopIteration as completed:
        return completed.value
    finally:
        steps.close()

def infer_pixels(image):
    if CONFIG.get('detector_key')==rfdetr.MODEL_KEY:
        h,w=image.shape[:2]
        return {'detections':rfdetr.infer(SESSION,image),'width':w,'height':h,'model':rfdetr.MODEL_KEY,'behaviorModelReady':bool(CONFIG.get('ollama'))}
    if CONFIG.get('detector_key')==rtdetr.MODEL_KEY:
        h,w=image.shape[:2]
        return {'detections':rtdetr.infer(SESSION,image),'width':w,'height':h,'model':rtdetr.MODEL_KEY,'behaviorModelReady':bool(CONFIG.get('ollama'))}
    h,w=image.shape[:2]; ratio=min(640/w,640/h)
    # 官方YOLOX ONNX输入是0..255的BGR，采用左上对齐letterbox；不能套用常见RGB/255预处理。
    tensor=np.full((640,640,3),114,np.float32)
    tensor[:int(h*ratio),:int(w*ratio)]=cv2.resize(image,(int(w*ratio),int(h*ratio)))
    output=SESSION.run(None,{SESSION.get_inputs()[0].name:tensor.transpose(2,0,1)[None]})[0][0].copy()
    grids=[];strides=[]
    for stride in (8,16,32):
        yy,xx=np.meshgrid(np.arange(640//stride),np.arange(640//stride),indexing='ij')
        grids.append(np.stack((xx,yy),axis=2).reshape(-1,2));strides.extend([stride]*((640//stride)**2))
    stride=np.array(strides)[:,None]
    output[:,:2]=(output[:,:2]+np.concatenate(grids))*stride
    output[:,2:4]=np.exp(np.clip(output[:,2:4],-15,15))*stride
    classes=output[:,5:].argmax(axis=1);scores=output[:,4]*output[np.arange(len(output)),classes+5]
    ids=np.where((scores>=.12)&np.isin(classes,[0,67]))[0];boxes=[];kept=[]
    for idx in ids:
        cx,cy,bw,bh=output[idx,:4]/ratio
        boxes.append([float(cx-bw/2),float(cy-bh/2),float(bw),float(bh)])
    for cls in (0,67):
        selected=[i for i,idx in enumerate(ids) if classes[idx]==cls]
        if not selected: continue
        keep=cv2.dnn.NMSBoxes([boxes[i] for i in selected],[float(scores[ids[i]]) for i in selected],.12,.45)
        kept.extend(selected[int(i)] for i in np.array(keep).reshape(-1))
    detections=[]
    for i in kept[:100]:
        idx=ids[i];x,y,bw,bh=boxes[i];x1=max(0,x)/w;y1=max(0,y)/h;x2=min(w,x+bw)/w;y2=min(h,y+bh)/h
        if x2<=x1 or y2<=y1: continue
        detections.append({'label':'person' if classes[idx]==0 else 'cell phone','score':round(float(scores[idx]),5),'box':{'x':x1,'y':y1,'w':x2-x1,'h':y2-y1},'helmet':None,'phoneUse':None,'photographing':None,'behaviorScore':None,'identityQuality':'Unknown'})
    return {'detections':detections,'width':w,'height':h,'model':CONFIG.get('detector_key','yolox-s-coco-0.1.1rc0'),'behaviorModelReady':bool(CONFIG.get('ollama'))}

async def realtime_phone_review(raw,person,phones):
    # 驻留只代表模型已加载；是否在途由全节点共享锁控制。重启先取得外部排空证据，
    # 不能把“模型空闲但仍驻留”永久当Busy，也不能在旧外部任务尚未排空时重投。
    if not CONFIG.get('ollama') or REVIEW_LOCK.locked():return {'status':'Unknown','reason':'ProviderBusy'}
    if BEHAVIOR_PROVIDER_GATE is None or not BEHAVIOR_PROVIDER_GATE.ready:
        return {'status':'Unknown','reason':BEHAVIOR_PROVIDER_GATE.reason if BEHAVIOR_PROVIDER_GATE else 'ProviderRecoveryPending'}
    async with REVIEW_LOCK:
        try:
            async with httpx.AsyncClient(timeout=5,follow_redirects=False,trust_env=False) as client:
                response=await client.get(CONFIG['ollama']+'/api/ps');response.raise_for_status()
                if not BEHAVIOR_PROVIDER_GATE.resident_allowed(response.json()):
                    return {'status':'Unknown','reason':BEHAVIOR_PROVIDER_GATE.reason}
            detected={'detections':[{'label':'person',**person}]+[{'label':'cell phone',**phone} for phone in phones]}
            result=await behavior(base64.b64encode(raw).decode(),detected)
            if result.get('behaviorModel')!=LIGHT_MODEL_ALIAS or result.get('behaviorDigest')!=CONFIG.get('behavior_digest'):
                return {'status':'Unknown','reason':'ProfileRejected'}
            row=result['detections'][0];score=row.get('behaviorScore')
            clean={'status':'Reviewed' if result.get('reviewedPeople') else 'Unknown','reason':result.get('behaviorErrorCode','CandidateOnly')}
            if type(score) in (int,float) and .8<=score<=1:
                clean['score']=score
                for key in ('phoneUse','photographing'):
                    if type(row.get(key)) is bool:clean[key]=row[key]
            return clean
        except (httpx.HTTPError,ValueError,KeyError,TypeError):return {'status':'Unknown','reason':'ProviderUnavailable'}

async def behavior(image,detected):
    light=CONFIG.get('behavior_model')==LIGHT_MODEL_ALIAS
    if light:
        # 单次原生成功不证明帽子或手机语义准确。未知必须清旧值，1B永不判断安全帽。
        for person in detected['detections']:
            if person.get('label')=='person':person.update(helmet=None,phoneUse=None,photographing=None,behaviorScore=None)
    if not CONFIG.get('ollama'):return detected
    try:registered_behavior_profile(CONFIG)
    except ValueError:
        detected.update(behaviorError='行为模型配置不符合固定profile，本帧行为未知',behaviorErrorCode='ProfileRejected',reviewedPeople=0)
        return detected
    # 先按受信人体框裁剪，再逐人复核：避免整幅宽景挤占上下文、多人编号串位和思考输出耗尽预算。
    schema={'type':'object','properties':{'helmet':{'type':['boolean','null']},'phoneUse':{'type':['boolean','null']},'photographing':{'type':['boolean','null']},'confidence':{'type':'number'}},'required':['helmet','phoneUse','photographing','confidence']}
    prompt='Inspect only the central person in this workshop crop. Return concise JSON. helmet=true only for a protective hardhat, false only if the head is clearly bare; otherwise null. phoneUse=true only for a visible phone actively looked at or manipulated; a tool is not a phone. photographing=true only for a visible phone/camera deliberately aimed outward in a photographing pose. Holding/looking at a phone does not prove photographing. For phoneUse and photographing, false requires sufficiently visible hands and pose to exclude the behavior; unseen hands, low resolution or occlusion means null. Never infer identity or work intent.'
    pixels=decode_image(image);height,width=pixels.shape[:2];people=[d for d in detected['detections'] if d['label']=='person'];started=time.monotonic();reviewed=0
    if light:
        detected.update(behaviorModel=CONFIG['behavior_model'],behaviorDigest=CONFIG['behavior_digest'],reviewedPeople=0,behaviorModelReady=False)
        # 独立检测到的手机必须在本人的原始ROI内；邻人手机或仅落在扩边crop都不授权任何bool。
        people=[person for person in people if phone_evidence(detected['detections'],person['box'],width,height)]
        if not people:return detected
        if BEHAVIOR_PROVIDER_GATE is None or not BEHAVIOR_PROVIDER_GATE.ready:
            detected.update(behaviorError='行为服务正在确认上次任务排空，本帧行为未知',
                behaviorErrorCode=BEHAVIOR_PROVIDER_GATE.reason if BEHAVIOR_PROVIDER_GATE else 'ProviderRecoveryPending')
            return detected
    candidate=CONFIG.get('behavior_mode','candidate')=='candidate';budget=290 if candidate else 75
    chat_inflight=False
    try:
        async with httpx.AsyncClient(timeout=10) as c:
            catalog=(await c.get(CONFIG['ollama']+'/api/tags')).json().get('models',[])
            installed=next((m for m in catalog if m.get('name')==CONFIG['behavior_model']),None)
            if not installed or installed.get('digest')!=CONFIG.get('behavior_digest'):
                detected['behaviorError']='行为模型尚未就绪或版本校验失败，本帧行为未知'
                if light:detected['behaviorErrorCode']='ModelNotReady'
                return detected
            detected.update(behaviorModel=CONFIG['behavior_model'],behaviorDigest=CONFIG['behavior_digest'],reviewedPeople=0)
            if light:detected['behaviorModelReady']=True
            for person in sorted(people,key=lambda p:p['box']['w']*p['box']['h'],reverse=True)[:6]:
                remaining=budget-(time.monotonic()-started)
                if remaining<=0:detected['behaviorError']='部分目标复核超时，其余行为未知';break
                box=person['box'];bw=box['w']*width;bh=box['h']*height
                if bh<80 or bw<24:continue
                x1=max(0,int(box['x']*width-bw*.25));x2=min(width,int((box['x']+box['w'])*width+bw*.25));y1=max(0,int(box['y']*height-bh*.08));y2=min(height,int((box['y']+box['h'])*height+bh*.05))
                crop=pixels[y1:y2,x1:x2];scale=min(1,512/max(crop.shape[:2]));crop=cv2.resize(crop,(max(1,round(crop.shape[1]*scale)),max(1,round(crop.shape[0]*scale))))
                ok,jpeg=cv2.imencode('.jpg',crop,[cv2.IMWRITE_JPEG_QUALITY,92])
                if not ok:continue
                # 四项JSON不需要长输出；限制上下文、图像与驻留，避免行为复核挤占人员检测资源。
                chat_inflight=True
                r=await c.post(CONFIG['ollama']+'/api/chat',timeout=min(remaining,290 if candidate else 45),json={'model':CONFIG['behavior_model'],'stream':False,'format':schema,'think':False,'keep_alive':0 if light else '1m','messages':[{'role':'user','content':prompt,'images':[base64.b64encode(jpeg).decode()]}],'options':behavior_options(CONFIG.get('behavior_gpu_layers'),model=CONFIG['behavior_model'])})
                chat_inflight=False
                r.raise_for_status();item=json.loads(r.json()['message']['content']);confidence=item.get('confidence')
                if type(confidence) not in (float,int) or not 0<=confidence<=1:continue
                person.update({k:item.get(k) if type(item.get(k))==bool else None for k in ('helmet','phoneUse','photographing')});person['behaviorScore']=confidence;reviewed+=1
                if light:person['helmet']=None
                # 放大不会恢复原始细节：远景头部不足以分清帽子/安全帽时，覆盖模型自报高置信为未知。
                if bw*.32<32 or bh*.18<24:person['helmet']=None
                phones=[d for d in detected['detections'] if d['label']=='cell phone' and d['score']>=.3 and d['box']['w']*width>=10 and d['box']['h']*height>=10 and x1/width<=d['box']['x']+d['box']['w']/2<=x2/width and y1/height<=d['box']['y']+d['box']['h']/2<=y2/height]
                if not phones:
                    for kind in ('phoneUse','photographing'):
                        if person[kind] is True:person[kind]=None
        detected.update(behaviorModel=CONFIG['behavior_model'],behaviorDigest=CONFIG['behavior_digest'],reviewedPeople=reviewed)
    except asyncio.CancelledError:
        if light and chat_inflight and BEHAVIOR_PROVIDER_GATE is not None:
            BEHAVIOR_PROVIDER_GATE.invalidate('ProviderTransportUncertain')
        raise
    except httpx.TimeoutException:
        if light and chat_inflight and BEHAVIOR_PROVIDER_GATE is not None:
            BEHAVIOR_PROVIDER_GATE.invalidate('ProviderTransportUncertain')
        detected.update(behaviorError='行为模型正在加载或处理超时，本帧未完成的行为未知',behaviorErrorCode='ReviewTimedOut',reviewedPeople=reviewed)
    except httpx.RequestError:
        # 传输已结束不等于提供器已停止；下一次须重新握手排空，不能叠加未知旧任务。
        if light and chat_inflight and BEHAVIOR_PROVIDER_GATE is not None:
            BEHAVIOR_PROVIDER_GATE.invalidate('ProviderTransportUncertain')
        detected.update(behaviorError='行为服务连接中断，本帧未完成的行为未知',behaviorErrorCode='ProviderUnavailable',reviewedPeople=reviewed)
    except (httpx.HTTPError,ValueError,KeyError,TypeError):detected.update(behaviorError='行为模型响应未通过校验，本帧未完成的行为未知',behaviorErrorCode='ResponseInvalid',reviewedPeople=reviewed)
    return detected

def phone_evidence(detections,person_box,width,height):
    """Independent detector evidence, never a VLM self-report or an expanded crop."""
    for item in detections:
        if not isinstance(item,dict) or item.get('label')!='cell phone':continue
        score,box=item.get('score'),item.get('box')
        if type(score) not in (float,int) or not math.isfinite(score) or score<.3 or not isinstance(box,dict):continue
        if any(type(box.get(key)) not in (float,int) or not math.isfinite(box[key]) for key in ('x','y','w','h')):continue
        x,y,w,h=(box[key] for key in ('x','y','w','h'))
        if (w*width>=10 and h*height>=10 and x>=0 and y>=0 and x+w<=1 and y+h<=1
                and person_box['x']<=x and x+w<=person_box['x']+person_box['w']
                and person_box['y']<=y and y+h<=person_box['y']+person_box['h']):return True
    return False

def prepare_analysis(asset_id,source):
    target=CONFIG['data']/asset_id/'analysis.mp4'
    if target.is_file():return True
    if shutil.disk_usage(CONFIG['data']).free<source.stat().st_size+2*1024**3:return False
    pending=target.with_name('analysis.pending.mp4')
    # 海康PS随机seek可能落在无参考帧的P帧上。顺序读一次并无损重封装MP4，生成正确关键帧索引。
    command=[imageio_ffmpeg.get_ffmpeg_exe(),'-nostdin','-hide_banner','-loglevel','error','-protocol_whitelist','file','-format_whitelist','mov,mp4,m4a,3gp,3g2,mj2,mpeg,mpegts,matroska,webm,avi,h264,hevc','-i',str(source),'-map','0:v:0','-c:v','copy','-an','-movflags','+faststart',str(pending),'-y']
    try:
        result=subprocess.run(command,capture_output=True,timeout=1200)
        if result.returncode or not pending.is_file() or pending.stat().st_size==0:return False
        pending.replace(target);return True
    finally:pending.unlink(missing_ok=True)

def transcode(asset_id,source):
    target=CONFIG['data']/asset_id/'playback.mp4'
    try:
        ff=CONFIG.get('ffmpeg') or imageio_ffmpeg.get_ffmpeg_exe()
        # 长录像转换与逐帧推理使用不同线程池，避免两项转码占满推理工作者。
        gpu=CONFIG.get('encoder')=='nvenc'
        cmd=[str(ff),'-nostdin','-hide_banner','-loglevel','error','-threads','2','-filter_threads','2','-protocol_whitelist','file','-format_whitelist','mov,mp4,m4a,3gp,3g2,mj2,mpeg,mpegts,matroska,webm,avi,h264,hevc']
        if gpu:cmd+=['-hwaccel','cuda']
        cmd+=['-i',str(source),'-map','0:v:0','-an','-vf','scale=min(1920\\,iw):-2']
        cmd+=['-c:v','h264_nvenc','-preset','p4','-rc','vbr','-cq','24','-b:v','0'] if gpu else ['-c:v','libx264','-preset','veryfast','-crf','22']
        cmd+=['-movflags','+faststart',str(target),'-y']
        r=subprocess.run(cmd,capture_output=True,timeout=12*3600)
        if r.returncode or not target.exists(): raise RuntimeError('媒体解码失败，请检查文件完整性/私有编码')
        prepare_analysis(asset_id,source)
        cap=cv2.VideoCapture(str(target));fps=cap.get(cv2.CAP_PROP_FPS);frames=cap.get(cv2.CAP_PROP_FRAME_COUNT);cap.release()
        with db() as c:c.execute("UPDATE media SET status='Ready',duration=?,frames=? WHERE id=?",(frames/fps if fps else 0,int(frames),asset_id))
    except Exception as e:
        with db() as c:c.execute("UPDATE media SET status='Failed',error=? WHERE id=?",('录像转换未完成，请检查节点、磁盘和编码器配置。',asset_id))

def asset_frame(row,seconds):
    source=CONFIG['data']/row['id']/'analysis.mp4'
    if not source.is_file():source=CONFIG['data']/row['id']/'playback.mp4'
    r=subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(),'-nostdin','-hide_banner','-loglevel','error','-threads','2','-protocol_whitelist','file,pipe','-format_whitelist','mov,mp4,m4a,3gp,3g2,mj2,mpeg,mpegts,matroska,webm,avi,h264,hevc','-ss',str(seconds),'-i',str(source),'-frames:v','1','-vf',r'scale=min(3840\,iw):-2','-f','image2pipe','-c:v','mjpeg','-q:v','2','pipe:1'],capture_output=True,timeout=20)
    if r.returncode or not r.stdout or len(r.stdout)>8*1024**2:raise ValueError('录像帧解码失败')
    return base64.b64encode(r.stdout).decode()

def media_segment(asset_id,index):
    key=(asset_id,index)
    if key in MEDIA_SEGMENTS:return MEDIA_SEGMENTS[key]
    source=CONFIG['data']/asset_id/'playback.mp4';gpu=CONFIG.get('encoder')=='nvenc'
    cmd=[imageio_ffmpeg.get_ffmpeg_exe(),'-nostdin','-hide_banner','-loglevel','error','-threads','2','-filter_threads','2','-ss',str(index*4),'-i',str(source),'-t','4','-map','0:v:0','-an','-vf',r'scale=-2:min(720\,ih)','-c:v','h264_nvenc' if gpu else 'libx264','-b:v','1000k','-maxrate','1300k','-bufsize','1300k','-g','60','-bf','0','-f','mpegts','-mpegts_copyts','1','-output_ts_offset',str(index*4),'pipe:1']
    r=subprocess.run(cmd,capture_output=True,timeout=18)
    if r.returncode or not r.stdout or len(r.stdout)>2*1024**2:raise ValueError('播放分段未生成')
    while MEDIA_SEGMENTS and sum(map(len,MEDIA_SEGMENTS.values()))+len(r.stdout)>32*1024**2:MEDIA_SEGMENTS.pop(next(iter(MEDIA_SEGMENTS)))
    MEDIA_SEGMENTS[key]=r.stdout
    return r.stdout

async def relay_media(asset_id:str,resource:str,request:Request):
    # 该路径必须经过普通身份验证/可信ASGI scope；不使用永久公开媒体地址。
    row=await readable_media(asset_id,await identity(request),request)
    if row['status']!='Ready':raise HTTPException(409,'媒体未就绪')
    if resource=='index.m3u8':
        count=math.ceil(row['duration']/4)
        playlist='#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:4\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-PLAYLIST-TYPE:VOD\n'
        playlist+=''.join(f'#EXTINF:{min(4,row["duration"]-i*4):.3f},\nsegment-{i}.ts\n' for i in range(count))+'#EXT-X-ENDLIST\n'
        return Response(playlist,media_type='application/vnd.apple.mpegurl')
    match=re.fullmatch(r'segment-(\d{1,6})\.ts',resource)
    if not match or int(match[1])*4>=row['duration']:raise HTTPException(404,'播放分段不存在')
    try:content=await asyncio.get_running_loop().run_in_executor(MEDIA_POOL,media_segment,asset_id,int(match[1]))
    except ValueError:raise HTTPException(502,'媒体分段尚不可播放')
    return Response(content,media_type='video/mp2t')

async def maintain_behavior_provider():
    # 恢复是单独的有界后台握手，不让人体/人脸等原生算子等待1B装卸。
    # 失败后最多每30秒重试；不因超时自行宣布旧任务已结束。
    while BEHAVIOR_PROVIDER_GATE is not None:
        if not BEHAVIOR_PROVIDER_GATE.ready and not REVIEW_LOCK.locked():
            async with REVIEW_LOCK:
                async with httpx.AsyncClient(base_url=CONFIG['ollama'],timeout=30,follow_redirects=False,trust_env=False) as client:
                    await BEHAVIOR_PROVIDER_GATE.recover(client)
        await asyncio.sleep(30)


@asynccontextmanager
async def node_lifespan(app):
    global REALTIME_FRAMES,REALTIME_FACE_DETECTOR
    global BEHAVIOR_PROVIDER_GATE
    global BEHAVIOR_JOBS,TIMELINE_SERVICE,FACE_LOCATIONS,PERSON_LOCATIONS,CURRENT_BEHAVIOR,TRACKING_SERVICE,TRACKING_FACE_DETECTOR,TRACKING_BATCHES,FILE_FRAME_SERVICE,FILE_FRAME_FACE_DETECTOR,HELMET_CANDIDATES,PUBLIC_TRIAL,PUBLIC_TRACKING_SERVICE
    init_storage();load_model()
    BEHAVIOR_PROVIDER_GATE=None
    if CONFIG.get('ollama') and CONFIG.get('behavior_model')==LIGHT_MODEL_ALIAS:
        try:
            registered_behavior_profile(CONFIG)
            BEHAVIOR_PROVIDER_GATE=OllamaRecoveryGate(LIGHT_MODEL_ALIAS,CONFIG['behavior_digest'])
        except ValueError:pass
    if FAST_FACE_DETECTOR is not None:FACE_LOCATIONS=FaceLocations(CONFIG,lambda image:detect_visible_faces(image,FAST_FACE_DETECTOR),NODE_VERSION)
    if CONFIG.get('current_person_model'):
        PERSON_LOCATIONS=PersonLocations(CONFIG,configured_current_person_detector(),NODE_VERSION)
        # 新定位通道只复用不可变 ONNX 会话；YuNet 的可变输入尺寸由专属实例/单线程持有。
        if FAST_FACE_DETECTOR is not None:
            REALTIME_FACE_DETECTOR=cv2.FaceDetectorYN.create(str(pathlib.Path(CONFIG['face_models'])/'face_detection_yunet_2023mar.onnx'),'',(640,640),.9,.3,100)
        # 全图轻模型先保近人，Nano用于轮转空间发现及原帧ROI复检，避免每帧重复大范围计算。
        realtime_people=configured_realtime_person_detector(PERSON_LOCATIONS.detect)
        REALTIME_FRAMES=RealtimeFrames(CONFIG,realtime_people,
            (lambda image:detect_visible_faces(image,REALTIME_FACE_DETECTOR)) if REALTIME_FACE_DETECTOR is not None else None,
            # 全图独立定位仍保留；可信人体只提供同帧原像素ROI，不能代替真实脸检测。
            faces_with_people=VisibleFaces(REALTIME_FACE_DETECTOR).locations if REALTIME_FACE_DETECTOR is not None else None,
            helmet=lambda:HELMET_CANDIDATES,phone=realtime_phone_review)
        await REALTIME_FRAMES.start()
        if FAST_FACE_DETECTOR is not None:
            # FaceDetectorYN owns mutable input dimensions; never share the old lane's instance across workers.
            TRACKING_FACE_DETECTOR=cv2.FaceDetectorYN.create(str(pathlib.Path(CONFIG['face_models'])/'face_detection_yunet_2023mar.onnx'),'',(640,640),.9,.3,100)
            TRACKING_SERVICE=TrackingService(CONFIG,PERSON_LOCATIONS.detect,lambda image:detect_visible_faces(image,TRACKING_FACE_DETECTOR),NODE_VERSION)
            await TRACKING_SERVICE.start()
            TRACKING_BATCHES=TrackingBatch(TRACKING_SERVICE)
            # 公共scope/ID与普通V9完全分离；共享已加载权重及YuNet，锁也必须共享以串行设置输入尺寸。
            PUBLIC_TRACKING_SERVICE=TrackingService(CONFIG,PERSON_LOCATIONS.detect,
                lambda image:detect_visible_faces(image,TRACKING_FACE_DETECTOR),NODE_VERSION,include_phone_evidence=True)
            PUBLIC_TRACKING_SERVICE.lock=TRACKING_SERVICE.lock
            await PUBLIC_TRACKING_SERVICE.start()
    if CONFIG.get('helmet_model'):
        try:
            # 专用PPE只占自身单槽/单核；旧RF或body-face主链忙时不排队争抢。
            HELMET_CANDIDATES=HelmetCandidates(CONFIG,HelmetDetector(CONFIG['helmet_model']),NODE_VERSION,
                    busy=lambda:INFER_LOCK.locked() or bool(TRACKING_SERVICE and TRACKING_SERVICE.lock.locked()))
        except Exception:
            # 可选模型缺失/不兼容不能使已有人员、人脸、录像服务一起启动失败。
            CONFIG['helmet_candidate_error']='HelmetProviderUnavailable'
            HELMET_CANDIDATES=None
    if CONFIG.get('file_frame_person_model'):
        # 仅固定1280权重；原640 current-person状态/阈值/协议均保持独立。
        detector=FileFrameDetector(CONFIG['file_frame_person_model'])
        if FAST_FACE_DETECTOR is not None:
            FILE_FRAME_FACE_DETECTOR=cv2.FaceDetectorYN.create(str(pathlib.Path(CONFIG['face_models'])/'face_detection_yunet_2023mar.onnx'),'',(640,640),.9,.3,100)
        FILE_FRAME_SERVICE=FileFrameService(CONFIG,detector,NODE_VERSION,infer_lock=INFER_LOCK,helmet=HELMET_CANDIDATES,
            faces=(lambda image:detect_visible_faces(image,FILE_FRAME_FACE_DETECTOR)) if FILE_FRAME_FACE_DETECTOR is not None else None)
        await FILE_FRAME_SERVICE.start()
    BEHAVIOR_JOBS=BehaviorJobs(CONFIG,CONFIG['data']/'behavior-jobs.sqlite',behavior,REVIEW_FRAMES,review_lock=REVIEW_LOCK)
    await BEHAVIOR_JOBS.start()
    CURRENT_BEHAVIOR=CurrentBehavior(CONFIG,BEHAVIOR_JOBS,REVIEW_FRAMES)
    # 匿名试用只接受平台后端的域分离签名，不授予普通身份、媒体或图库权限。
    PUBLIC_TRIAL=PublicTrialService(CONFIG,people=PERSON_LOCATIONS,helmet=HELMET_CANDIDATES,
        reviewer=behavior,review_lock=REVIEW_LOCK,capabilities=public_trial_capabilities,version=NODE_VERSION,
        tracking=PUBLIC_TRACKING_SERVICE,tracking_algorithm=TRACKING_ALGORITHM if PUBLIC_TRACKING_SERVICE is not None else None)
    TIMELINE_SERVICE=TimelineService(CONFIG,infer_image,INFER_LOCK,POOL,detection_model,NODE_VERSION,behavior_jobs=lambda:BEHAVIOR_JOBS,faces=TimelineFaces(extract_faces,timeline_backend,CaptureArchiveUnavailable),infer_steps=infer_image_steps)
    await TIMELINE_SERVICE.jobs.start()
    relay_task=None
    if CONFIG.get('relay_credential'):
        from relay import Relay
        relay_task=asyncio.create_task(Relay(app,CONFIG).run())
    maintenance_task=asyncio.create_task(maintain_private_state())
    provider_task=asyncio.create_task(maintain_behavior_provider()) if BEHAVIOR_PROVIDER_GATE is not None else None
    try:yield
    finally:
        if provider_task:provider_task.cancel();await asyncio.gather(provider_task,return_exceptions=True)
        # 先排空试用所复用的原生工作，再释放人员与安全帽模型，避免取消后并发重用。
        if REALTIME_FRAMES is not None:await REALTIME_FRAMES.close();REALTIME_FRAMES=None
        REALTIME_FACE_DETECTOR=None
        if PUBLIC_TRIAL is not None:await PUBLIC_TRIAL.close();PUBLIC_TRIAL=None
        if PUBLIC_TRACKING_SERVICE is not None:await PUBLIC_TRACKING_SERVICE.close();PUBLIC_TRACKING_SERVICE=None
        if FILE_FRAME_SERVICE is not None:await FILE_FRAME_SERVICE.close();FILE_FRAME_SERVICE=None
        if HELMET_CANDIDATES is not None:await HELMET_CANDIDATES.close();HELMET_CANDIDATES=None
        FILE_FRAME_FACE_DETECTOR=None
        TRACKING_BATCHES=None
        if TRACKING_SERVICE is not None:await TRACKING_SERVICE.close();TRACKING_SERVICE=None
        TRACKING_FACE_DETECTOR=None
        if FACE_LOCATIONS is not None:await FACE_LOCATIONS.close();FACE_LOCATIONS=None
        if PERSON_LOCATIONS is not None:await PERSON_LOCATIONS.close();PERSON_LOCATIONS=None
        await TIMELINE_SERVICE.jobs.close();TIMELINE_SERVICE=None
        await BEHAVIOR_JOBS.close();BEHAVIOR_JOBS=None
        BEHAVIOR_PROVIDER_GATE=None
        CURRENT_BEHAVIOR=None
        maintenance_task.cancel();await asyncio.gather(maintenance_task,return_exceptions=True)
        if relay_task:relay_task.cancel();await asyncio.gather(relay_task,return_exceptions=True)
        REVIEW_FRAMES.clear()
        POOL.shutdown(wait=False,cancel_futures=True)
        MEDIA_POOL.shutdown(wait=False,cancel_futures=True)

@asynccontextmanager
async def lifespan(app):
    global REALTIME_FRAMES,REALTIME_FACE_DETECTOR
    global IDENTITY_POOL,FILE_FRAME_SERVICE,FILE_FRAME_FACE_DETECTOR,HELMET_CANDIDATES
    pool=IdentityPool(CONFIG['api'],CONFIG['tenant'])
    await pool.start();IDENTITY_POOL=pool
    try:
        # 启动失败也回收连接；正常关闭先排空原有节点工作，再关闭身份传输。
        async with node_lifespan(app):yield
    finally:
        # node_lifespan在后续服务启动失败、尚未yield时也须回收新增显示池和原生任务。
        if REALTIME_FRAMES is not None:
            await REALTIME_FRAMES.close();REALTIME_FRAMES=None
        REALTIME_FACE_DETECTOR=None
        if FILE_FRAME_SERVICE is not None:
            await FILE_FRAME_SERVICE.close();FILE_FRAME_SERVICE=None
        FILE_FRAME_FACE_DETECTOR=None
        if HELMET_CANDIDATES is not None:
            await HELMET_CANDIDATES.close();HELMET_CANDIDATES=None
        IDENTITY_POOL=None
        await pool.aclose()

def discard_upload(asset_id):
    if not re.fullmatch(r'[a-f0-9]{32}',asset_id):raise ValueError('上传编号无效')
    folder=CONFIG['data']/asset_id;parts=folder/'parts'
    if folder.is_symlink() or parts.is_symlink() or (parts.exists() and any(p.is_symlink() for p in parts.iterdir())):raise ValueError('上传目录包含意外链接')
    with db() as c:
        changed=c.execute("UPDATE media SET status='Failed',error='上传已取消或长时间未继续' WHERE id=? AND status='Receiving'",(asset_id,)).rowcount
    if changed:
        if parts.exists():shutil.rmtree(parts)
        (folder/'upload.json').unlink(missing_ok=True)
    return bool(changed)

def sweep_private_state():
    # 到期主动回收内存，不能只禁止引用而把原始帧留到下一次识别。
    for key in list(REVIEW_FRAMES):
        if REVIEW_FRAMES[key]['expires']<=time.monotonic():REVIEW_FRAMES.pop(key,None)
    with db() as c:receiving=c.execute("SELECT id FROM media WHERE status='Receiving' AND source='File'").fetchall()
    for row in receiving:
        metadata=CONFIG['data']/row['id']/'upload.json'
        if metadata.is_file():
            try:
                meta=json.loads(metadata.read_text())
                if time.time()-meta.get('touched',meta['expires']-86400)>900:discard_upload(row['id'])
            except (OSError,ValueError,KeyError):continue

async def maintain_private_state():
    while True:
        await asyncio.sleep(15)
        try:sweep_private_state()
        except (OSError,sqlite3.Error):CONFIG['maintenance_error']='私有临时数据回收未完成'

app=FastAPI(title='Vision Edge',lifespan=lifespan)
app.get('/relay-media/{asset_id}/{resource}')(relay_media)

async def bounded_json(request,limit=13*1024**2):
    # Content-Length可省略或伪造，因此按实际流累计限制，避免chunked请求耗尽内存。
    raw=bytearray()
    async for chunk in request.stream():
        raw.extend(chunk)
        if len(raw)>limit:raise HTTPException(413,'请求正文超限')
    try:
        body=json.loads(raw)
        if not isinstance(body,dict):raise ValueError()
        return body
    except (ValueError,TypeError):raise HTTPException(400,'JSON正文无效')

def admit_media(owner,length=0):
    with db() as c:
        active=c.execute("SELECT COUNT(*) FROM media WHERE owner=? AND status IN ('Receiving','Processing')",(owner,)).fetchone()[0]
    if active>=2:raise HTTPException(429,'当前用户已有两个处理中录像，请等待完成')
    if shutil.disk_usage(CONFIG['data']).free<max(2*1024**3,length*3):raise HTTPException(507,'视觉节点磁盘空间不足')

@app.middleware('http')
async def renewed_session(request,call_next):
    response=await call_next(request)
    if getattr(request.state,'renewed_token',None):response.headers['authorization']=request.state.renewed_token
    return response

def tracking_capabilities():
    return {'serverTrackingReady':TRACKING_SERVICE is not None,'serverTrackingProtocol':TRACKING_PROTOCOL,
            'serverTrackingTransport':'direct','serverTrackingMaxFps':5,
            'serverTrackingAlgorithm':TRACKING_ALGORITHM,
            'serverTrackingBatchReady':TRACKING_BATCHES is not None,'serverTrackingBatchMaxFrames':TRACKING_BATCH_MAX_FRAMES,
            'serverTrackingBatchProtocol':TRACKING_BATCH_PROTOCOL,
            'serverTrackingModel':TRACKING_SERVICE.model if TRACKING_SERVICE is not None else None,
            'serverTrackingModelSha256':TRACKING_SERVICE.model_sha if TRACKING_SERVICE is not None else None,
            'serverTrackingAccuracyValidated':False}

def file_frame_capabilities():
    ready=FILE_FRAME_SERVICE is not None
    faces=ready and FILE_FRAME_SERVICE.faces is not None
    return {'fileFrameDisplayReady':ready,'fileFrameDisplayProtocol':FILE_FRAME_PROTOCOL,
            'fileFrameDisplayTransport':'direct','fileFrameDisplayPipeline':FILE_FRAME_PIPELINE,
            'fileFrameDisplayPipelineHash':FILE_FRAME_PIPELINE_HASH,'fileFrameDisplayModel':FILE_FRAME_MODEL,'fileFrameDisplayModelSha256':FILE_FRAME_MODEL_SHA,
            'fileFrameDisplayMaxPixels':8294400,'fileFrameDisplayAccuracyValidated':False,
            'fileFrameDisplayFaceReady':faces,'fileFrameDisplayFaceModel':'opencv-yunet-2023mar+face-location-v1' if faces else None,
            'fileFrameDisplayFaceModelSha256':FACE_HASHES['face_detection_yunet_2023mar.onnx'] if faces else None}

def helmet_capabilities():
    return {'helmetCandidateReady':HELMET_CANDIDATES is not None and not HELMET_CANDIDATES.closed,
            'helmetCandidateProtocol':HELMET_PROTOCOL,'helmetCandidateProfile':HELMET_PROFILE,
            'helmetCandidateModelSha256':HELMET_MODEL_SHA,'helmetCandidateAccuracyValidated':False,
            'helmetCandidateMode':'candidate','helmetCandidateMaxSourceAgeMs':HELMET_SOURCE_AGE,
            'helmetCandidateMaxResultAgeMs':HELMET_RESULT_AGE}

def behavior_capabilities():
    try:profile=registered_behavior_profile(CONFIG)
    except ValueError:profile=None
    light=profile=='internvl3-1b-phone-candidate'
    return {'behaviorModelConfigured':profile is not None,'behaviorMode':CONFIG.get('behavior_mode','candidate'),
            'behaviorProfile':profile,'behaviorModel':CONFIG.get('behavior_model') if profile else None,
            'behaviorModelDigest':CONFIG.get('behavior_digest') if profile else None,
            'behaviorSupportedKinds':['phoneUse','photographing'] if light else ['helmet','phoneUse','photographing'] if profile else [],
            'behaviorHelmetSupported':bool(profile) and not light,'behaviorRequiresPhoneEvidence':light,
            'behaviorAccuracyValidated':False,
            'behaviorProviderReady':bool(BEHAVIOR_PROVIDER_GATE and BEHAVIOR_PROVIDER_GATE.ready) if light else None,
            'behaviorProviderState':BEHAVIOR_PROVIDER_GATE.reason if BEHAVIOR_PROVIDER_GATE is not None else 'NotConfigured' if not profile else 'LegacyProfile'}

def configured_current_person_detector():
    if CONFIG.get('realtime_refiner_model'):
        return PersonDetector(CONFIG['current_person_model'],allow_spinning=False)
    return PersonDetector(CONFIG['current_person_model'])


def configured_realtime_person_detector(fallback):
    # This selector reads trusted local node configuration, never an HTTP parameter.
    if CONFIG.get('realtime_refiner_model'):
        if not CONFIG.get('realtime_person_model'):
            raise ValueError('FOV refiner requires the explicitly configured Nano discovery model')
        primary=PersonDetector(CONFIG['realtime_person_model'],allow_spinning=False)
        refiner=PersonDetector(CONFIG['realtime_refiner_model'],allow_spinning=False)
        factory=FastPersonDetector if primary.sha256 in {FAST_GLOBAL_SHA,RECT_GLOBAL_SHA} else FovPersonDetector
        return factory(primary,fallback,refiner=refiner,spatial_baseline='yolox')
    return (RealtimePersonDetector(PersonDetector(CONFIG['realtime_person_model']),fallback,spatial_baseline='yolox')
            if CONFIG.get('realtime_person_model') else fallback)


def realtime_capabilities():
    people=REALTIME_FRAMES.people if REALTIME_FRAMES is not None else None
    result={'realtimeFramesReady':people is not None and (people.sha256 in {'c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063','3fcbba0f68bad4939fdf1c38f432783b95691e2869af3be369780aa5be67abb2'} or getattr(people,'algorithm',None) in {FAST_ALGORITHM,RECT_ALGORITHM,HARDPOS_RECT_ALGORITHM} and people.sha256==realtime_primary_for(people.algorithm)),
            'realtimeFramesProtocol':REALTIME_PROTOCOL,'realtimeFramesAlgorithm':getattr(people,'algorithm',REALTIME_ALGORITHM),
            'realtimeFramesModelSha256':people.sha256 if people is not None else None,'realtimeFramesMaxFps':5,
            'realtimeFramesMaxLongEdge':1920,'realtimeFacePipeline':FACE_PIPELINE}
    algorithm=getattr(people,'algorithm',None)
    expected=realtime_artifacts_for(algorithm)
    if expected is not None:
        artifacts=getattr(people,'model_artifacts',None)
        result['realtimeFramesReady']=result['realtimeFramesReady'] and artifacts==expected and people.sha256==realtime_primary_for(algorithm)
        if result['realtimeFramesReady']:result['realtimeFramesModelArtifacts']=dict(expected)
    if (result['realtimeFramesReady'] and algorithm==HARDPOS_RECT_ALGORITHM
            and callable(getattr(REALTIME_FRAMES,'_uses_async_phone',None)) and REALTIME_FRAMES._uses_async_phone()):
        # Candidate delivery changed explicitly; PhoneVisible never means phone use.
        result.update(realtimePhoneCandidatePolicy='AsyncOriginalPTSReview/1',
                      realtimePhoneNativeMaxInflight=1,realtimePhoneNativeQueueCapacity=0,
                      realtimePhoneNativeMinIntervalMs=2000)
    return result

def public_trial_capabilities():
    # 白名单投影不包含身份、人脸、媒体目录、服务地址或私密配置。
    return {**helmet_capabilities(),**behavior_capabilities(),**realtime_capabilities(),
            'publicTrialReady':PUBLIC_TRIAL is not None,'publicTrialProtocol':'VisionPublicTrial/1',
            'personLocationsReady':PERSON_LOCATIONS is not None and not PERSON_LOCATIONS.closed,
            'personLocationsModel':PERSON_LOCATIONS.model if PERSON_LOCATIONS is not None else None,
            'personLocationsModelSha256':PERSON_LOCATIONS.detect.sha256 if PERSON_LOCATIONS is not None else None,
            'nodeVersion':NODE_VERSION,'accuracyValidated':False}

@app.post('/public-trial')
async def public_trial(request:Request):
    # HMAC 验签由隔离的试用服务完成；互联网请求不能借此进入 identity 或私有端点。
    if PUBLIC_TRIAL is None:raise HTTPException(503,'PublicTrialNotReady')
    body=await bounded_json(request,768*1024)
    try:return JSONResponse(await PUBLIC_TRIAL.handle(body),headers={'Cache-Control':'no-store'})
    except PublicTrialError as error:raise HTTPException(error.status,str(error))

@app.post('/realtime/frames')
async def realtime_frame(request:Request):
    # 授权先于读取图像；不接受 URL、模型路径、身份或浏览器自报坐标。
    if REALTIME_FRAMES is None:raise HTTPException(503,'RealtimeNotReady')
    try:
        grant=REALTIME_FRAMES.grant(request.headers.get('x-vision-grant'),request.headers.get('x-vision-signature'))
        raw_meta=request.headers.get('x-vision-frame','')
        if len(raw_meta)>2048:raise RealtimeError(400,'RealtimeMetadataInvalid')
        try:meta=json.loads(raw_meta,object_pairs_hook=realtime_unique)
        except (ValueError,TypeError,RecursionError):raise RealtimeError(400,'RealtimeMetadataInvalid') from None
        if request.headers.get('content-type')!='image/jpeg':raise RealtimeError(400,'RealtimeImageInvalid')
        raw=bytearray()
        async for chunk in request.stream():
            raw.extend(chunk)
            if len(raw)>512*1024:raise RealtimeError(413,'RealtimeImageTooLarge')
        async def identify(encoded,faces):
            if await identity(request)!=grant.get('owner'):raise RealtimeError(403,'RealtimeScopeRejected')
            detections=[{'label':'person','box':row['box'],'faceBox':row['box']} for row in faces]
            # 身份特征只在已授权后台旁路生成，不进入定位响应，不下载模板到浏览器。
            async with INFER_LOCK:
                features=await asyncio.get_running_loop().run_in_executor(POOL,extract_faces,base64.b64encode(encoded).decode(),detections)
            if not features:return []
            matched=await signed_backend(request,{'action':'MatchFaces','faces':features,'consent':True})
            rows=[]
            for row in matched.get('Matches',[]):
                index=row.get('index')
                if (type(index) is int and 0<=index<len(faces) and all(isinstance(row.get(k),str) and 0<len(row[k])<=200 for k in ('subjectId','subjectName'))
                        and type(row.get('similarity')) in (int,float) and .6<=row['similarity']<=1):
                    rows.append({'id':faces[index]['id'],**{k:row[k] for k in ('subjectId','subjectName','similarity')}})
            return rows
        value=await REALTIME_FRAMES.frame(grant,meta,bytes(raw),identify=identify if grant['protocol']==PRIVATE_GRANT_PROTOCOL and grant['identity'] else None)
        return JSONResponse(value,headers={'Cache-Control':'no-store'})
    except RealtimeError as error:raise HTTPException(error.status,str(error))

def private_realtime_lease(value):
    now=round(time.time()*1000)
    if now>=value['sessionExpiresAtMs']:raise HTTPException(403,'RealtimeSessionExpired')
    value={**value,'issuedAtMs':now,'expiresAtMs':min(now+30000,value['sessionExpiresAtMs']),'nonce':secrets.token_hex(16)}
    raw=json.dumps(value,separators=(',',':'),allow_nan=False)
    signature=base64.b64encode(hmac.new(CONFIG['signing_key'].encode(),(PRIVATE_GRANT_PROTOCOL+'\n'+raw).encode(),hashlib.sha256).digest()).decode()
    return {'ticket':hashlib.sha256(raw.encode()).hexdigest(),'session':value['session'],'source':value['source'],'expiresAtMs':value['expiresAtMs'],
            'sessionExpiresAtMs':value['sessionExpiresAtMs'],'maxLongEdge':value['maxLongEdge'],'grant':raw,'signature':signature}

@app.post('/realtime/private-open')
async def realtime_private_open(request:Request):
    owner=await identity(request)
    if REALTIME_FRAMES is None:raise HTTPException(503,'RealtimeNotReady')
    body=await bounded_json(request,4096)
    if (not isinstance(body,dict) or set(body)!={'sourceKind','identity','consent'} or body['sourceKind'] not in ('File','Camera','Gateway')
            or type(body['identity']) is not bool or type(body['consent']) is not bool or body['identity'] and not body['consent']):
        raise HTTPException(400,'RealtimePrivateScopeInvalid')
    now=round(time.time()*1000)
    value=private_realtime_lease({'protocol':PRIVATE_GRANT_PROTOCOL,'tenant':CONFIG['tenant'].lower(),
        'session':secrets.token_hex(16),'source':secrets.token_hex(16),'actor':hashlib.sha256(('private:'+owner).encode()).hexdigest(),
        'owner':owner,'identity':body['identity'],'sessionExpiresAtMs':now+300000,'maxFrames':1200,'minIntervalMs':200,'maxLongEdge':1920})
    return JSONResponse(value,headers={'Cache-Control':'no-store'})

@app.post('/realtime/private-renew')
async def realtime_private_renew(request:Request):
    owner=await identity(request)
    if REALTIME_FRAMES is None:raise HTTPException(503,'RealtimeNotReady')
    body=await bounded_json(request,8192)
    if not isinstance(body,dict) or set(body)!={'grant','signature'}:raise HTTPException(400,'RealtimePrivateScopeInvalid')
    try:
        grant=REALTIME_FRAMES.grant(body['grant'],body['signature'],cleanup=True)
        if grant['protocol']!=PRIVATE_GRANT_PROTOCOL or grant['owner']!=owner:raise RealtimeError(403,'RealtimeScopeRejected')
        state=REALTIME_FRAMES._state(grant,create=False)
        if state and state['closed']:raise RealtimeError(403,'RealtimeSessionExpired')
        return JSONResponse(private_realtime_lease(grant),headers={'Cache-Control':'no-store'})
    except RealtimeError as error:raise HTTPException(error.status,str(error))

@app.post('/realtime/close')
async def realtime_close(request:Request):
    if REALTIME_FRAMES is None:raise HTTPException(503,'RealtimeNotReady')
    try:
        # 到期宽限仅允许撤销及排空，不能读结果或再启动算子。
        grant=REALTIME_FRAMES.grant(request.headers.get('x-vision-grant'),request.headers.get('x-vision-signature'),cleanup=True)
        return JSONResponse(await REALTIME_FRAMES.close_session(grant),headers={'Cache-Control':'no-store'})
    except RealtimeError as error:raise HTTPException(error.status,str(error))

@app.post('/helmet-candidates')
async def helmet_candidates(request:Request):
    # 身份先于provider就绪检查，每次请求均走当前DiyToken；中继不能绕过直连同帧证据。
    owner=await identity(request)
    if request.scope.get('vision_relay_actor'):raise HTTPException(409,'安全帽同帧候选需要已登记的HTTPS直连节点')
    if HELMET_CANDIDATES is None:raise HTTPException(503,'安全帽候选模型尚未配置')
    body=await bounded_json(request,2*1024*1024)
    try:return JSONResponse(await HELMET_CANDIDATES.locate(owner,body),headers={'Cache-Control':'no-store'})
    except FaceLocationError as error:raise HTTPException(error.status,str(error))

@app.get('/health')
async def health():return {**realtime_capabilities(),**tracking_capabilities(),**file_frame_capabilities(),**helmet_capabilities(),**behavior_capabilities(),'ready':SESSION is not None,'detector':CONFIG.get('detector_key'),'model':detection_model(),'nodeVersion':NODE_VERSION,'providers':CONFIG.get('active_providers',[]),'behaviorJobsSupported':True,'currentBehaviorJobsSupported':CURRENT_BEHAVIOR is not None and PERSON_LOCATIONS is not None and behavior_capabilities()['behaviorModelConfigured'],'faceDetectionReady':FACE_DETECTOR is not None,'faceModel':FACE_DETECTION_MODEL if FACE_DETECTOR is not None else None,'identityModelReady':FACE_RECOGNIZER is not None,'relayOnline':bool(CONFIG.get('relay_online')),'relayStatus':CONFIG.get('relay_last_error',''),'relayLastOnlineMs':CONFIG.get('relay_last_online_ms')}

@app.get('/capabilities')
async def capabilities(request:Request):
    await identity(request)
    return {**realtime_capabilities(),**tracking_capabilities(),**file_frame_capabilities(),**helmet_capabilities(),**behavior_capabilities(),'detectorReady':SESSION is not None,'maxUploadBytes':MAX_UPLOAD,'behaviorJobsSupported':True,'currentBehaviorJobsSupported':CURRENT_BEHAVIOR is not None and PERSON_LOCATIONS is not None and behavior_capabilities()['behaviorModelConfigured'],'faceDetectionReady':FACE_DETECTOR is not None,'faceModel':FACE_DETECTION_MODEL if FACE_DETECTOR is not None else None,'identityModelReady':FACE_RECOGNIZER is not None,'sourceKinds':['File','Camera','Gateway'],'importsAvailable':bool(CONFIG.get('imports')),'timelineTransport':'direct','timelineReady':TIMELINE_SERVICE is not None,'timelineMaxFrames':8,'faceLocationsReady':FACE_LOCATIONS is not None,'faceLocationsTransport':'direct','personLocationsReady':PERSON_LOCATIONS is not None,'personLocationsTransport':'direct','personLocationsModel':PERSON_LOCATIONS.model if PERSON_LOCATIONS is not None else None,'personLocationsModelSha256':PERSON_LOCATIONS.detect.sha256 if PERSON_LOCATIONS is not None else None}

def file_frame_service(request):
    if request.scope.get('vision_relay_actor'):raise HTTPException(409,'原帧显示需要已登记的HTTPS直连节点')
    if FILE_FRAME_SERVICE is None:raise HTTPException(503,'原帧显示模型尚未就绪')
    return FILE_FRAME_SERVICE

@app.post('/file-frame-jobs')
async def create_file_frame_job(request:Request):
    service=file_frame_service(request);owner=await identity(request);body=await bounded_json(request,4096)
    try:
        result=await service.submit(owner,body,getattr(request.state,'renewed_token',None) or request.headers.get('authorization',''))
        return JSONResponse(result,status_code=202,headers={'Cache-Control':'no-store'})
    except TimelineError as error:raise HTTPException(error.status,str(error))
    except MediaReadError as error:raise HTTPException(400,str(error))

@app.get('/file-frame-jobs/{job_id}')
async def read_file_frame_job(job_id:str,request:Request):
    service=file_frame_service(request);owner=await identity(request)
    try:return JSONResponse(await service.read(owner,job_id,getattr(request.state,'renewed_token',None) or request.headers.get('authorization','')),headers={'Cache-Control':'no-store'})
    except TimelineError as error:raise HTTPException(error.status,str(error))
    except MediaReadError as error:raise HTTPException(400,str(error))

@app.delete('/file-frame-jobs/{job_id}')
async def cancel_file_frame_job(job_id:str,request:Request):
    service=file_frame_service(request);owner=await identity(request)
    try:return JSONResponse(await service.cancel(owner,job_id),headers={'Cache-Control':'no-store'})
    except TimelineError as error:raise HTTPException(error.status,str(error))

def timeline_service(request):
    if request.scope.get('vision_relay_actor'):raise HTTPException(409,'远程录像时间轴需要已登记的 HTTPS 直连节点')
    if TIMELINE_SERVICE is None:raise HTTPException(503,'时间轴服务尚未启动')
    return TIMELINE_SERVICE

@app.post('/timeline-jobs')
async def create_timeline_job(request:Request):
    service=timeline_service(request);owner=await identity(request);body=await bounded_json(request,4096)
    try:
        result=await service.submit(owner,body,getattr(request.state,'renewed_token',None) or request.headers.get('authorization',''))
        return JSONResponse(result,status_code=202,headers={'Cache-Control':'no-store'})
    except TimelineError as error:raise HTTPException(error.status,str(error))
    except MediaReadError as error:raise HTTPException(400,str(error))

@app.get('/timeline-jobs/{job_id}')
async def read_timeline_job(job_id:str,request:Request):
    service=timeline_service(request);owner=await identity(request)
    try:return JSONResponse(service.jobs.read(owner,job_id),headers={'Cache-Control':'no-store'})
    except TimelineError as error:raise HTTPException(error.status,str(error))

@app.delete('/timeline-jobs/{job_id}')
async def cancel_timeline_job(job_id:str,request:Request):
    service=timeline_service(request);owner=await identity(request)
    try:return JSONResponse(service.jobs.cancel(owner,job_id),headers={'Cache-Control':'no-store'})
    except TimelineError as error:raise HTTPException(error.status,str(error))

@app.get('/streams')
async def streams(request:Request):
    await identity(request)
    return [{'id':s['id'],'name':s['name']} for s in CONFIG.get('streams',[]) if permitted_stream(s,request)]

@app.post('/streams/{stream_id}/ticket')
async def stream_ticket(stream_id:str,request:Request):
    await identity(request)
    if not any(s['id']==stream_id and permitted_stream(s,request) for s in CONFIG.get('streams',[])):raise HTTPException(404,'未登记监控源或没有权限')
    token=secrets.token_urlsafe(32)
    with db() as c:
        c.execute('DELETE FROM stream_tickets WHERE expires<?',(time.time(),))
        c.execute('INSERT INTO stream_tickets VALUES(?,?,?)',(hashlib.sha256(token.encode()).hexdigest(),stream_id,time.time()+300))
    return {'path':f'/gateway/{token}/{stream_id}/index.m3u8','expiresIn':300}

@app.get('/gateway/{token}/{stream_id}/{resource:path}')
async def gateway(token:str,stream_id:str,resource:str,request:Request):
    # 浏览器从不提交RTSP地址；只允许本机MediaMTX中事先登记的路径，票据不授予任意代理能力。
    with db() as c:
        ticket=c.execute('SELECT stream FROM stream_tickets WHERE hash=? AND stream=? AND expires>?',(hashlib.sha256(token.encode()).hexdigest(),stream_id,time.time())).fetchone()
    stream=next((s for s in CONFIG.get('streams',[]) if s['id']==stream_id),None)
    if not ticket or stream is None:raise HTTPException(401,'监控流授权已过期')
    if not re.fullmatch(r'[A-Za-z0-9_.-]{1,180}',resource) or '..' in resource:raise HTTPException(400,'监控流资源无效')
    patterns={'session':r'[a-fA-F0-9-]{36}','cookieCheck':r'1','_HLS_msn':r'\d{1,15}','_HLS_part':r'\d{1,8}','_HLS_skip':r'(YES|v2)'}
    if any(k not in patterns or not re.fullmatch(patterns[k],v) for k,v in request.query_params.multi_items()):raise HTTPException(400,'监控流参数无效')
    async with httpx.AsyncClient(timeout=15,auth=CONFIG.get('gateway_auth')) as client:
        params=dict(request.query_params)
        if resource=='index.m3u8':params['cookieCheck']='1'
        r=await client.get(CONFIG['gateway_base']+'/'+stream['path']+'/'+resource,params=params)
    if len(r.content)>32*1024**2:raise HTTPException(502,'监控流片段超限')
    if r.status_code!=200:raise HTTPException(502,'监控源暂无可播放画面')
    return Response(r.content,media_type=r.headers.get('content-type','application/octet-stream'),headers={'Cache-Control':'no-store','Referrer-Policy':'no-referrer'})

@app.post('/face-locations')
async def face_locations(request:Request):
    if request.scope.get('vision_relay_actor'):raise HTTPException(409,'快速人脸定位需要已登记的HTTPS直连节点')
    owner=await identity(request)
    if FACE_LOCATIONS is None:raise HTTPException(503,'快速人脸定位尚未就绪')
    body=await bounded_json(request,1024*1024+1024)
    try:return JSONResponse(await FACE_LOCATIONS.locate(owner,body),headers={'Cache-Control':'no-store'})
    except FaceLocationError as error:raise HTTPException(error.status,str(error))

@app.post('/person-locations')
async def person_locations(request:Request):
    if request.scope.get('vision_relay_actor'):raise HTTPException(409,'当前人体定位需要已登记的HTTPS直连节点')
    owner=await identity(request)
    if PERSON_LOCATIONS is None:raise HTTPException(503,'当前人体定位尚未就绪')
    body=await bounded_json(request,1024*1024+1024)
    try:
        result=await PERSON_LOCATIONS.locate(owner,body)
        if CURRENT_BEHAVIOR is not None:
            identifier=CURRENT_BEHAVIOR.remember(owner,body,result)
            if identifier:result['reviewFrameId']=identifier
        return JSONResponse(result,headers={'Cache-Control':'no-store'})
    except FaceLocationError as error:raise HTTPException(error.status,str(error))

@app.post('/tracking-frames')
async def tracking_frame(request:Request):
    if request.scope.get('vision_relay_actor'):raise HTTPException(409,'同步画面跟踪需要已登记的HTTPS直连节点')
    owner=await identity(request)
    if TRACKING_SERVICE is None:raise HTTPException(503,'同步画面跟踪尚未就绪')
    body=await bounded_json(request,1024*1024+2048)
    try:
        result=await TRACKING_BATCHES.single(owner,body) if TRACKING_BATCHES is not None else await TRACKING_SERVICE.locate(owner,body)
        return JSONResponse(result,headers={'Cache-Control':'no-store'})
    except FaceLocationError as error:raise HTTPException(error.status,str(error))

@app.post('/tracking-batches')
async def tracking_batch(request:Request):
    if request.scope.get('vision_relay_actor'):raise HTTPException(409,'同步连续帧需要已登记的HTTPS直连节点')
    owner=await identity(request)
    if TRACKING_BATCHES is None:raise HTTPException(503,'同步连续帧尚未就绪')
    body=await bounded_json(request,5*1024*1024+4096)
    try:return JSONResponse(await TRACKING_BATCHES.submit(owner,body),headers={'Cache-Control':'no-store'})
    except FaceLocationError as error:raise HTTPException(error.status,str(error))

@app.post('/current-behavior-jobs')
async def submit_current_behavior_job(request:Request):
    if request.scope.get('vision_relay_actor'):raise HTTPException(409,'当前行为复核需要已登记的HTTPS直连节点')
    owner=await identity(request);body=await bounded_json(request,1024)
    if CURRENT_BEHAVIOR is None:raise HTTPException(503,'当前行为复核尚未就绪')
    try:
        result=CURRENT_BEHAVIOR.submit(owner,body)
        return JSONResponse(result,status_code=202 if result.get('id') else 200,headers={'Cache-Control':'no-store'})
    except BehaviorJobError as error:raise HTTPException(error.status_code,str(error))

@app.post('/detect')
async def detect(request:Request):
    owner=await identity(request)
    if int(request.headers.get('content-length','0'))>13*1024**2:raise HTTPException(413,'单帧超限')
    body=await bounded_json(request)
    if not isinstance(body.get('session'),str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,80}',body['session']):raise HTTPException(400,'会话编号无效')
    if type(body.get('sequence'))!=int or not 0<=body['sequence']<=2147483647:raise HTTPException(400,'帧序号无效')
    if type(body.get('time')) not in (float,int) or not math.isfinite(body['time']) or not 0<=body['time']<=1e9:raise HTTPException(400,'媒体时间无效')
    if (body.get('identity') is True or body.get('captureFaces') is True) and body.get('consent') is not True:raise HTTPException(400,'人脸识别或采集需要已授权的本次请求')
    media_row=await readable_media(body['assetId'],owner,request) if body.get('assetId') else None
    if media_row and (media_row['status']!='Ready' or not isinstance(body.get('time'),(int,float)) or not 0<=body['time']<=media_row['duration']+.25):raise HTTPException(400,'媒体尚未就绪或时间超出录像范围')
    if media_row:
        # 录像直接从节点提取原分辨率帧，避免手机画布缩图导致小手机/安全帽丢失。
        try:body['image']=await asyncio.get_running_loop().run_in_executor(POOL,asset_frame,media_row,body['time'])
        except (ValueError,cv2.error):raise HTTPException(400,'该时刻无法解码出有效录像帧')
    if INFER_LOCK.locked():raise HTTPException(429,'视觉节点正在处理上一帧，请降低识别频率')
    async with INFER_LOCK:
        started=time.monotonic()
        try: result=await asyncio.get_running_loop().run_in_executor(POOL,infer_image,body.get('image'))
        except (ValueError,TypeError):raise HTTPException(400,'图片编码或格式无效')
        frame_id=secrets.token_hex(16);image_sha=hashlib.sha256(body['image'].encode()).hexdigest();backend_actions=[]
        if body.get('identity') is True:
            faces=await asyncio.get_running_loop().run_in_executor(POOL,extract_faces,body['image'],result['detections'])
            if faces:
                matched=await signed_backend(request,{'action':'MatchFaces','faces':faces,'consent':True})
                if matched.get('__backend'):backend_actions.append(matched['__backend'])
                for face in faces:result['detections'][face['index']]['identityQuality']='QualifiedUnmatched'
                for person in matched.get('Matches',[]):
                    if type(person.get('index'))==int and 0<=person['index']<len(result['detections']):result['detections'][person['index']].update({k:person[k] for k in ('subjectId','subjectName','identityQuality','similarity') if k in person})
        if body.get('captureFaces') is True and result['valid']:
            faces=await asyncio.get_running_loop().run_in_executor(POOL,extract_faces,body['image'],result['detections'],True)
            if faces:
                try:
                    captured=await signed_backend(request,{'action':'CaptureFaces','faces':faces,'consent':True,'valid':True,'session':body['session'],'sequence':body['sequence'],'time':body['time'],'frameId':frame_id,'imageSha256':image_sha,'galleryModel':'opencv-sface-2021dec-gallery-v1'})
                except CaptureArchiveUnavailable:
                    result.update(captureStatus='Failed',captureError='人脸归档未完成，人员识别继续；请检查后台归档配置。',samplesAdded=0)
                else:
                    if captured.get('__backend'):
                        if not request.scope.get('vision_relay_actor'):raise HTTPException(502,'直连人脸归档回执含非预期私有动作')
                        backend_actions.append(captured['__backend'])
                    else:
                        added,matches=validate_capture_receipt(captured)
                        for person in matches:
                            if not isinstance(person,dict) or type(person.get('index'))!=int or not 0<=person['index']<len(result['detections']) or result['detections'][person['index']]['label']!='person':raise HTTPException(502,'人脸归档匹配索引无效')
                            result['detections'][person['index']].update({k:person[k] for k in ('gallerySubjectId','gallerySubjectName') if k in person})
                        result.update(captureStatus='Completed',samplesAdded=added)
        if backend_actions:result['__backend']=backend_actions[0] if len(backend_actions)==1 else backend_actions
        result['elapsedMs']=round((time.monotonic()-started)*1000);result['time']=body.get('time')
        observation={'owner':owner,'tenant':CONFIG['tenant'],'session':body['session'],'sequence':body['sequence'],'time':body['time'],'wallTimeMs':round(time.time()*1000),'detections':result['detections'],'valid':result['valid'],'discontinuity':body.get('discontinuity') is True,'model':result['model'],'nodeVersion':NODE_VERSION,'faceModel':result.get('faceModel'),'frameId':frame_id,'imageSha256':image_sha}
        if 'samplesAdded' in result:observation['samplesAdded']=result['samplesAdded']
        if 'captureStatus' in result:observation['captureStatus']=result['captureStatus']
        if media_row:observation.update(assetId=media_row['id'],videoDuration=media_row['duration'])
        result['observation']=json.dumps(observation,ensure_ascii=False,separators=(',',':'))
        result['signature']=base64.b64encode(hmac.new(CONFIG['signing_key'].encode(),result['observation'].encode(),hashlib.sha256).digest()).decode()
        # 原始帧只保留在有界内存里供同用户异步复核，不落盘、不回传给浏览器。
        for cached in list(REVIEW_FRAMES):
            if REVIEW_FRAMES[cached]['expires']<time.monotonic():REVIEW_FRAMES.pop(cached,None)
        while REVIEW_FRAMES and sum(len(v['image']) for v in REVIEW_FRAMES.values())+len(body['image'])>24*1024**2:REVIEW_FRAMES.pop(next(iter(REVIEW_FRAMES)))
        REVIEW_FRAMES[frame_id]={'owner':owner,'image':body['image'],'expires':time.monotonic()+110}
        result['reviewFrameId']=frame_id
        return result

@app.post('/review')
async def review(request:Request):
    owner=await identity(request);body=await bounded_json(request)
    if CONFIG.get('ollama') and CONFIG.get('behavior_mode','candidate')!='validated':raise HTTPException(409,'未验证行为模型请使用异步候选作业，不得写入正式行为统计')
    if REVIEW_LOCK.locked():raise HTTPException(429,'行为模型正在复核上一帧')
    original=body.get('observation','');signature=base64.b64encode(hmac.new(CONFIG['signing_key'].encode(),original.encode(),hashlib.sha256).digest()).decode()
    if not hmac.compare_digest(signature,str(body.get('signature',''))):raise HTTPException(400,'复核帧签名无效')
    frame=json.loads(original)
    if frame.get('owner')!=owner or frame.get('tenant')!=CONFIG['tenant'] or abs(time.time()*1000-frame.get('wallTimeMs',0))>120000:raise HTTPException(400,'复核帧归属或时间无效')
    cached=REVIEW_FRAMES.get(body.get('reviewFrameId'))
    if cached and cached['owner']==owner and cached['expires']>time.monotonic():body['image']=cached['image']
    if frame.get('imageSha256')!=hashlib.sha256(str(body.get('image','')).encode()).hexdigest():raise HTTPException(400,'复核图片与检测帧不一致或已过期')
    async with REVIEW_LOCK:
        result=await behavior(body['image'],{'detections':frame['detections']})
        frame.update(action='Review',detections=result['detections'],wallTimeMs=round(time.time()*1000))
        observation=json.dumps(frame,ensure_ascii=False,separators=(',',':'))
        return {'observation':observation,'signature':base64.b64encode(hmac.new(CONFIG['signing_key'].encode(),observation.encode(),hashlib.sha256).digest()).decode(),'behaviorError':result.get('behaviorError'),'behaviorModelReady':bool(CONFIG.get('ollama'))}

def behavior_jobs():
    if BEHAVIOR_JOBS is None:raise HTTPException(503,'行为作业服务未启动')
    return BEHAVIOR_JOBS

@app.post('/behavior-jobs')
async def submit_behavior_job(request:Request):
    owner=await identity(request);body=await bounded_json(request)
    try:return JSONResponse(behavior_jobs().submit(owner,body),status_code=202,headers={'Cache-Control':'no-store'})
    except BehaviorJobError as error:raise HTTPException(error.status_code,str(error))

@app.get('/behavior-jobs/{job_id}')
async def read_behavior_job(job_id:str,request:Request):
    owner=await identity(request)
    try:return JSONResponse(behavior_jobs().read(owner,job_id),headers={'Cache-Control':'no-store'})
    except BehaviorJobError as error:raise HTTPException(error.status_code,str(error))

@app.delete('/behavior-jobs/{job_id}')
async def cancel_behavior_job(job_id:str,request:Request):
    owner=await identity(request)
    try:return JSONResponse(behavior_jobs().cancel(owner,job_id),headers={'Cache-Control':'no-store'})
    except BehaviorJobError as error:raise HTTPException(error.status_code,str(error))

@app.post('/faces/enroll')
async def enroll_face(request:Request):
    await identity(request);body=await bounded_json(request)
    if body.get('consent') is not True:raise HTTPException(400,'录入人脸需要本次明确授权确认')
    async with INFER_LOCK:
        try:faces=await asyncio.get_running_loop().run_in_executor(POOL,extract_faces,body.get('image'))
        except (ValueError,TypeError):raise HTTPException(400,'人脸图片无效或模型未就绪')
        if len(faces)!=1:raise HTTPException(400,'需要一张清晰正面单人照，人脸宽高至少80像素；请靠近摄像头')
        # 原始人脸和向量只在节点与可信接口之间短暂存在，浏览器仅接收录入回执。
        return await signed_backend(request,{'action':'EnrollFace','personId':body.get('personId'),'consent':True,'embedding':faces[0]['embedding']})

@app.post('/assets')
async def upload(request:Request):
    owner=await identity(request);name=request.headers.get('x-file-name','video')
    if not re.fullmatch(r'[A-Za-z0-9_.% -]{1,240}',name):raise HTTPException(400,'文件名无效')
    length=int(request.headers.get('content-length','0'))
    if length>MAX_UPLOAD:raise HTTPException(413,'视频最多8GiB')
    admit_media(owner,length)
    asset=secrets.token_hex(16);folder=CONFIG['data']/asset;folder.mkdir();source=folder/'source.bin'
    with db() as c:c.execute('INSERT INTO media(id,tenant,owner,name,status,error,created,duration,frames,source) VALUES(?,?,?,?,?,?,?,?,?,?)',(asset,CONFIG['tenant'],owner,name,'Receiving','',time.time(),0,0,'File'))
    total=0
    try:
        with source.open('wb') as f:
            async for chunk in request.stream():
                total+=len(chunk)
                if total>MAX_UPLOAD:raise HTTPException(413,'视频最多8GiB')
                if shutil.disk_usage(CONFIG['data']).free<2*1024**3:raise HTTPException(507,'视觉节点磁盘空间不足')
                f.write(chunk)
        if not total:raise HTTPException(400,'视频为空')
        with db() as c:c.execute("UPDATE media SET status='Processing' WHERE id=?",(asset,))
        MEDIA_POOL.submit(transcode,asset,source)
        return {'id':asset,'status':'Processing','bytes':total}
    except Exception:
        with db() as c:c.execute("UPDATE media SET status='Failed',error='上传中断' WHERE id=?",(asset,))
        if source.exists():source.unlink()
        raise

@app.post('/uploads')
async def begin_upload(request:Request):
    owner=await identity(request);body=await bounded_json(request,4096);length=body.get('bytes');name=body.get('name')
    if type(length)!=int or not 0<length<=MAX_UPLOAD or not isinstance(name,str) or not 1<=len(name)<=240:raise HTTPException(400,'上传文件信息无效')
    admit_media(owner,length)
    asset=secrets.token_hex(16);folder=CONFIG['data']/asset;folder.mkdir();(folder/'parts').mkdir()
    (folder/'upload.json').write_text(json.dumps({'bytes':length,'partBytes':524288,'expires':time.time()+86400,'touched':time.time()}))
    with db() as c:c.execute('INSERT INTO media VALUES(?,?,?,?,?,?,?,?,?,?)',(asset,CONFIG['tenant'],owner,name,'Receiving','',time.time(),0,0,'File'))
    return {'id':asset,'partBytes':524288,'parts':math.ceil(length/524288)}

@app.post('/uploads/{asset_id}/part')
async def upload_part(asset_id:str,request:Request):
    owner=await identity(request);body=await bounded_json(request,750000);row=owned(asset_id,owner)
    if row['status']!='Receiving':raise HTTPException(409,'上传已结束')
    folder=CONFIG['data']/asset_id;meta=json.loads((folder/'upload.json').read_text());index=body.get('index')
    if meta['expires']<time.time() or type(index)!=int or not 0<=index<math.ceil(meta['bytes']/meta['partBytes']):raise HTTPException(400,'上传分段无效或已过期')
    try:raw=base64.b64decode(body.get('data',''),validate=True)
    except (ValueError,TypeError):raise HTTPException(400,'上传分段编码无效')
    expected=min(meta['partBytes'],meta['bytes']-index*meta['partBytes'])
    if len(raw)!=expected or hashlib.sha256(raw).hexdigest()!=body.get('sha256'):raise HTTPException(400,'上传分段长度或校验不匹配')
    part=folder/'parts'/f'{index}.part'
    if part.exists() and part.read_bytes()!=raw:raise HTTPException(409,'同一分段内容发生变化')
    if not part.exists():
        if shutil.disk_usage(CONFIG['data']).free<2*1024**3:raise HTTPException(507,'视觉节点磁盘空间不足')
        temporary=part.with_suffix('.pending');temporary.write_bytes(raw);temporary.replace(part)
    meta['touched']=time.time();(folder/'upload.json').write_text(json.dumps(meta))
    return {'saved':True,'index':index}

@app.post('/uploads/{asset_id}/cancel')
async def cancel_upload(asset_id:str,request:Request):
    row=owned(asset_id,await identity(request))
    # 合并/转码一旦已接管，取消不能删除其输入；用户仍可在录像库查询结果。
    if row['status']!='Receiving':return {'cancelled':row['status']=='Failed','status':row['status']}
    return {'cancelled':discard_upload(asset_id),'status':'Failed'}

@app.post('/uploads/{asset_id}/commit')
async def commit_upload(asset_id:str,request:Request):
    row=owned(asset_id,await identity(request))
    if row['status'] in ('Processing','Ready'):return {'id':asset_id,'status':row['status']}
    if row['status']!='Receiving':raise HTTPException(409,'上传不可提交')
    folder=CONFIG['data']/asset_id;meta=json.loads((folder/'upload.json').read_text());count=math.ceil(meta['bytes']/meta['partBytes'])
    if any(not (folder/'parts'/f'{i}.part').is_file() for i in range(count)):raise HTTPException(409,'上传分段不完整')
    with db() as c:
        acquired=c.execute("UPDATE media SET status='Processing' WHERE id=? AND status='Receiving'",(asset_id,)).rowcount
    if not acquired:raise HTTPException(409,'录像已提交或取消')
    def assemble():
        with (folder/'source.bin').open('wb') as target:
            for i in range(count):
                with (folder/'parts'/f'{i}.part').open('rb') as part:shutil.copyfileobj(part,target,1024*1024)
        if (folder/'source.bin').stat().st_size!=meta['bytes']:raise ValueError('录像大小不匹配')
        # 仅回收本次上传的临时分段；源文件保留供节点转码/复核。
        for i in range(count):(folder/'parts'/f'{i}.part').unlink()
        (folder/'parts').rmdir();(folder/'upload.json').unlink()
    try:await asyncio.get_running_loop().run_in_executor(MEDIA_POOL,assemble)
    except (OSError,ValueError):
        with db() as c:c.execute("UPDATE media SET status='Failed',error='上传合并未完成，请重新上传' WHERE id=?",(asset_id,))
        raise HTTPException(400,'上传合并未完成，请重新上传')
    MEDIA_POOL.submit(transcode,asset_id,folder/'source.bin')
    return {'id':asset_id,'status':'Processing'}

@app.get('/imports')
async def imports(request:Request):
    await identity(request)
    if not admin(request):raise HTTPException(403,'只有当前租户管理员可读取本机登记录像')
    root=CONFIG.get('imports')
    return [{'key':hashlib.sha256(p.name.encode()).hexdigest()[:24],'name':p.name,'bytes':p.stat().st_size} for p in sorted(root.glob('*.mp4'))] if root else []

@app.post('/imports/{key}')
async def import_media(key:str,request:Request):
    owner=await identity(request);root=CONFIG.get('imports');source=next((p for p in root.glob('*.mp4') if hashlib.sha256(p.name.encode()).hexdigest()[:24]==key),None) if root else None
    if not admin(request):raise HTTPException(403,'只有当前租户管理员可载入本机登记录像')
    if source is None:raise HTTPException(404,'未登记录像')
    admit_media(owner,source.stat().st_size)
    asset=secrets.token_hex(16);(CONFIG['data']/asset).mkdir()
    with db() as c:c.execute('INSERT INTO media(id,tenant,owner,name,status,error,created,duration,frames,source) VALUES(?,?,?,?,?,?,?,?,?,?)',(asset,CONFIG['tenant'],owner,source.name,'Processing','',time.time(),0,0,'RegisteredFile'))
    MEDIA_POOL.submit(transcode,asset,source)
    return {'id':asset,'status':'Processing'}

@app.get('/assets/{asset_id}')
async def status(asset_id:str,request:Request):
    row=await readable_media(asset_id,await identity(request),request);return {k:row[k] for k in ('id','name','status','error','duration','frames')}

@app.get('/assets')
async def assets(request:Request):
    owner=await identity(request)
    with db() as c:rows=c.execute('SELECT id,name,status,duration,created FROM media WHERE owner=? AND tenant=? ORDER BY created DESC LIMIT 50',(owner,CONFIG['tenant'])).fetchall()
    return [dict(r) for r in rows]

@app.delete('/assets/{asset_id}')
async def delete_asset(asset_id:str,request:Request):
    row=owned(asset_id,await identity(request))
    if row['status'] in ('Receiving','Processing'):raise HTTPException(409,'录像处理中，请完成后删除')
    if not re.fullmatch(r'[a-f0-9]{32}',asset_id):raise HTTPException(400,'媒体编号无效')
    folder=CONFIG['data']/asset_id
    if folder.is_symlink() or any(p.is_symlink() for p in folder.rglob('*')):raise HTTPException(409,'媒体目录包含意外链接')
    # 只清理本节点随机编号目录；RegisteredFile的客户原件位于目录之外，永不删除。
    if folder.exists():shutil.rmtree(folder)
    with db() as c:
        c.execute('DELETE FROM tickets WHERE media=?',(asset_id,));c.execute('DELETE FROM media WHERE id=?',(asset_id,))
    return {'deleted':True}

@app.post('/assets/{asset_id}/ticket')
async def ticket(asset_id:str,request:Request):
    row=await readable_media(asset_id,await identity(request),request)
    if row['status']!='Ready':raise HTTPException(409,'视频尚未就绪')
    token=secrets.token_urlsafe(32)
    with db() as c:
        c.execute('DELETE FROM tickets WHERE expires<?',(time.time(),));c.execute('INSERT INTO tickets VALUES(?,?,?)',(hashlib.sha256(token.encode()).hexdigest(),asset_id,time.time()+300))
    return {'path':'/playback/'+asset_id+'?ticket='+token,'expiresIn':300}

@app.get('/playback/{asset_id}')
async def playback(asset_id:str,request:Request):
    token=request.query_params.get('ticket','')
    with db() as c:row=c.execute('SELECT media FROM tickets WHERE hash=? AND media=? AND expires>?',(hashlib.sha256(token.encode()).hexdigest(),asset_id,time.time())).fetchone()
    if not row:raise HTTPException(401,'播放授权已过期，请重新获取')
    return FileResponse(CONFIG['data']/asset_id/'playback.mp4',media_type='video/mp4',headers={'Cache-Control':'no-store','Referrer-Policy':'no-referrer'})

def gateway_base(settings):
    # 仅来自运维只读配置，浏览器不能指定抓取目标；容器内使用服务名替代宿主环回地址。
    value=settings.get('baseUrl','http://127.0.0.1:61506').rstrip('/')
    parsed=urlsplit(value)
    if parsed.scheme not in ('http','https') or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment or parsed.path not in ('','/'):
        raise ValueError('监控网关地址必须为不含凭据的HTTP(S)来源')
    return value

def behavior_options(gpu_layers=None,*,model=MODEL_ALIAS):
    if model==LIGHT_MODEL_ALIAS:
        if gpu_layers is not None and (type(gpu_layers)!=int or gpu_layers!=0):raise ValueError('轻量行为模型固定CPU执行')
        return {'temperature':0,'num_ctx':1024,'num_batch':32,'num_thread':2,'num_gpu':0,'seed':0,'num_predict':128}
    options={'temperature':0,'num_ctx':2048,'num_predict':128}
    if gpu_layers is not None:
        if type(gpu_layers)!=int or not 0<=gpu_layers<=200:raise ValueError('行为模型GPU层数必须为0至200的整数')
        options['num_gpu']=gpu_layers
    return options

def configure_cors(application,origins):
    # 只允许已登记来源与固定运输头。新二进制通道必须通过真实预检，路由拦截测试不能代替它。
    application.add_middleware(CORSMiddleware,allow_origins=origins,allow_methods=['GET','POST','DELETE'],
        allow_headers=['authorization','osclient','content-type','x-file-name','x-vision-grant','x-vision-signature','x-vision-frame'],
        expose_headers=['authorization','content-length','content-range','accept-ranges'])

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--data',required=True);parser.add_argument('--model',required=True);parser.add_argument('--api',required=True);parser.add_argument('--tenant',required=True);parser.add_argument('--signing-key-file',required=True);parser.add_argument('--relay-credential-file');parser.add_argument('--face-models');parser.add_argument('--port',type=int,default=61502);parser.add_argument('--host',default='127.0.0.1');parser.add_argument('--origin',action='append',default=[]);parser.add_argument('--imports');parser.add_argument('--ollama');parser.add_argument('--behavior-model',default=MODEL_ALIAS);parser.add_argument('--behavior-digest');parser.add_argument('--behavior-gpu-layers',type=int);parser.add_argument('--behavior-mode',choices=['candidate','validated'],default='candidate');parser.add_argument('--streams');parser.add_argument('--provider',choices=['auto','cpu','directml','cuda'],default='auto');parser.add_argument('--encoder',choices=['cpu','nvenc'],default='cpu');parser.add_argument('--current-person-model');parser.add_argument('--realtime-person-model');parser.add_argument('--realtime-refiner-model');parser.add_argument('--file-frame-person-model');parser.add_argument('--helmet-model');parser.add_argument('--bundled-models',choices=['auto','disabled'],default='auto');args=parser.parse_args()
    optional=optional_models(args.current_person_model,args.file_frame_person_model,mode=args.bundled_models)
    # 独立节点的受信只读配置；不从匿名请求、租户V8或任意URL选择权重。
    optional['realtime_person_model']=pathlib.Path(args.realtime_person_model).resolve() if args.realtime_person_model else None
    optional['realtime_refiner_model']=pathlib.Path(args.realtime_refiner_model).resolve() if args.realtime_refiner_model else None
    try:
        optional['helmet_model']=optional_model_path('helmet_model',args.helmet_model,mode=args.bundled_models)
    except (ValueError,OSError):
        # 可选PPE层被拒绝时只关闭此provider，不降格为假正常，也不拖垮原人体/人脸服务。
        optional['helmet_model']=None
        CONFIG['helmet_candidate_error']='HelmetModelRejected'
    key=pathlib.Path(args.signing_key_file).read_text().strip()
    relay_credential=pathlib.Path(args.relay_credential_file) if args.relay_credential_file else pathlib.Path(args.signing_key_file).parent/'relay.key.dpapi'
    if relay_credential.is_file():CONFIG['relay_credential']=str(relay_credential)
    if len(key)<32:raise RuntimeError('签名密钥至少32个字符')
    if args.ollama:registered_behavior_profile(vars(args))
    CONFIG.update(data=pathlib.Path(args.data).resolve(),model=pathlib.Path(args.model).resolve(),api=args.api.rstrip('/'),tenant=args.tenant,signing_key=key,face_models=pathlib.Path(args.face_models).resolve() if args.face_models else None,imports=pathlib.Path(args.imports).resolve() if args.imports else None,ollama=args.ollama,behavior_model=args.behavior_model,behavior_digest=args.behavior_digest,behavior_gpu_layers=args.behavior_gpu_layers,behavior_mode=args.behavior_mode,provider=args.provider,encoder=args.encoder)
    CONFIG.update(optional,bundled_models=args.bundled_models)
    behavior_options(args.behavior_gpu_layers,model=args.behavior_model)
    registered=json.loads(pathlib.Path(args.streams).read_text(encoding='utf-8-sig')) if args.streams else {'streams':[]}
    for s in registered['streams']:
        if not re.fullmatch(r'[A-Za-z0-9_-]{1,64}',s['id']) or not re.fullmatch(r'[A-Za-z0-9_-]{1,64}',s['path']):raise RuntimeError('监控源登记无效')
    credentials=registered.get('gateway',{})
    CONFIG.update(streams=registered['streams'],gateway_base=gateway_base(credentials),gateway_auth=(credentials['user'],credentials['password']) if credentials.get('user') and credentials.get('password') else None)
    configure_cors(app,args.origin)
    import uvicorn
    uvicorn.run(app,host=args.host,port=args.port,access_log=False)

if __name__=='__main__':main()
