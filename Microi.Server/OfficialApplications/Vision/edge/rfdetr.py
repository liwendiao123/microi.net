"""RF-DETR Large 560 导出契约；冻结权重与 ImageNet 预处理，不能套用 RT-DETR 的 /255 输入。"""
import numpy as np
import cv2
from PIL import Image

MODEL_SHA256='3dded29a94ddaf3835a5c982a243f8f4aec7da22d47a0c8c690ba7d7fb658d6a'
MODEL_KEY='rf-detr-large-560-coco-4988fba'

def preprocess(image):
    rgb=Image.fromarray(cv2.cvtColor(image,cv2.COLOR_BGR2RGB)).resize((560,560),Image.Resampling.BILINEAR)
    value=np.asarray(rgb,dtype=np.float32)/255
    value=(value-np.array([.485,.456,.406],np.float32))/np.array([.229,.224,.225],np.float32)
    return value.transpose(2,0,1)[None]

def infer(session,image):
    boxes,logits=session.run(['pred_boxes','logits'],{'pixel_values':preprocess(image)})
    probability=1/(1+np.exp(-np.clip(logits[0],-80,80)));classes=probability.argmax(-1);scores=probability.max(-1);result=[]
    # RF-DETR 保留 COCO 91 类编号；person=1 / cell phone=77，不是连续 80 类的 0 / 67。
    for i,score in enumerate(scores):
        if classes[i] not in (1,77) or score<.35:continue
        cx,cy,w,h=map(float,boxes[0,i]);left=max(0,cx-w/2);top=max(0,cy-h/2);right=min(1,cx+w/2);bottom=min(1,cy+h/2)
        if right<=left or bottom<=top:continue
        result.append({'label':'person' if classes[i]==1 else 'cell phone','score':round(float(score),5),'box':{'x':left,'y':top,'w':right-left,'h':bottom-top},'helmet':None,'phoneUse':None,'photographing':None,'behaviorScore':None,'identityQuality':'Unknown'})
    return result
