"""固定 RT-DETRv2 ONNX 契约；不接受请求方指定模型或预处理。"""
import numpy as np
from PIL import Image
import cv2

MODEL_SHA256='d6d5ce9f633189539bc892c70b6a60120a32a9799798811daeb8456f9b9e2c15'
MODEL_KEY='rtdetr-v2-r50vd-coco-1699ea0'

def preprocess(image):
    # 官方 RTDetrImageProcessor：RGB、bilinear 640×640、/255、不减均值、不 letterbox。
    rgb=Image.fromarray(cv2.cvtColor(image,cv2.COLOR_BGR2RGB)).resize((640,640),Image.Resampling.BILINEAR)
    return (np.asarray(rgb,dtype=np.float32)/255).transpose(2,0,1)[None]

def infer(session,image):
    logits,boxes=session.run(['logits','pred_boxes'],{'pixel_values':preprocess(image)})
    probability=1/(1+np.exp(-np.clip(logits[0],-80,80)))
    classes=probability.argmax(-1);scores=probability.max(-1);result=[]
    for i,score in enumerate(scores):
        if classes[i] not in (0,67) or score<.35:continue
        cx,cy,w,h=map(float,boxes[0,i]);left=max(0,cx-w/2);top=max(0,cy-h/2);right=min(1,cx+w/2);bottom=min(1,cy+h/2)
        if right<=left or bottom<=top:continue
        result.append({'label':'person' if classes[i]==0 else 'cell phone','score':round(float(score),5),'box':{'x':left,'y':top,'w':right-left,'h':bottom-top},'helmet':None,'phoneUse':None,'photographing':None,'behaviorScore':None,'identityQuality':'Unknown'})
    return result

def partial_body(box,width,height):
    """近镜头只见局部肢体时拒绝人数断言；不能用一条腿推断一个员工在岗。"""
    edges=sum([box['x']<=.015,box['y']<=.015,box['x']+box['w']>=.985,box['y']+box['h']>=.985])
    aspect=box['w']*width/max(1,box['h']*height)
    return edges>=2 and box['w']*box['h']>.25 and box['y']>.3 and aspect>1.4
