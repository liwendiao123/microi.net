"""Cheap current/previous HD difference is ROI scheduling information only."""
import math
import cv2
import numpy as np

def axis(length,edge):
    if edge>=length:return [0]
    out=list(range(0,length-edge+1,max(1,round(edge*2/3))))
    if out[-1]!=length-edge:out.append(length-edge)
    return out

def lattice(width,height,ratio):
    edge=min(width,height,max(16,math.ceil(width*ratio)))
    return [(x,y,edge,edge) for y in axis(height,edge) for x in axis(width,edge)]

def best_region(box,regions,width,height):
    x1,y1,w,h=box;x2=x1+w;y2=y1+h;choices=[]
    for i,(x,y,rw,rh) in enumerate(regions):
        common=max(0,min(x2,x+rw)-max(x1,x))*max(0,min(y2,y+rh)-max(y1,y))
        fraction=common/max(1,w*h)
        # Original-image boundaries have no extra source context outside them. Only internal
        # crop sides constrain available padding; otherwise a near-zero source-edge gap masks
        # meaningful differences between two valid current-image crop contexts.
        internal=[value for enabled,value in ((x>0,x1-x),(y>0,y1-y),(x+rw<width,x+rw-x2),(y+rh<height,y+rh-y2)) if enabled]
        margin=min(internal) if internal else float('inf')
        center_distance=((x+rw/2-(x1+x2)/2)/max(1,rw))**2+((y+rh/2-(y1+y2)/2)/max(1,rh))**2
        choices.append((fraction,margin,-center_distance,-i,i))
    return regions[max(choices)[4]]

def motion_candidates(current,previous,*,trusted_boxes=(),limit=3):
    if (not isinstance(current,np.ndarray) or current.dtype!=np.uint8 or current.ndim!=3 or current.shape[2]!=3):raise ValueError('current uint8 BGR required')
    if type(limit) is not int or not 0<=limit<=3:raise ValueError('motion scheduling limit must be0..3')
    height,width=current.shape[:2]
    if min(height,width)<16:raise ValueError('source too small')
    empty={'regions':[],'components':[],'globalMotion':False,'motionFraction':0.,'previousValid':False}
    if previous is None:return empty
    if not isinstance(previous,np.ndarray) or previous.shape!=current.shape or previous.dtype!=np.uint8:raise ValueError('previous frame must match the same source dimensions')
    scale=min(1,640/max(width,height));mw,mh=round(width*scale),round(height*scale)
    def gray(image):return cv2.GaussianBlur(cv2.cvtColor(cv2.resize(image,(mw,mh),interpolation=cv2.INTER_AREA),cv2.COLOR_BGR2GRAY),(3,3),0)
    mask=(cv2.absdiff(gray(current),gray(previous))>=15).astype(np.uint8)
    fraction=float(mask.mean());base={'previousValid':True,'motionFraction':fraction,'globalMotion':fraction>=.35}
    if base['globalMotion']:return dict(base,regions=[],components=[])
    for box in trusted_boxes:
        x1=max(0,int(box['x']*mw));y1=max(0,int(box['y']*mh));x2=min(mw,math.ceil((box['x']+box['w'])*mw));y2=min(mh,math.ceil((box['y']+box['h'])*mh))
        if x2>x1 and y2>y1:mask[y1:y2,x1:x2]=0
    mask=cv2.morphologyEx(mask,cv2.MORPH_CLOSE,np.ones((3,3),np.uint8))
    count,labels,stats,centers=cv2.connectedComponentsWithStats(mask,8);components=[]
    for i in range(1,count):
        x,y,w,h,area=map(int,stats[i])
        if area<4:continue
        box=(x*width/mw,y*height/mh,w*width/mw,h*height/mh)
        boundary=x<=2 or y<=2 or x+w>=mw-2 or y+h>=mh-2
        ratio=.15 if boundary else .20;region=best_region(box,lattice(width,height,ratio),width,height)
        components.append({'box':box,'area':area,'boundary':boundary,'gridRatio':ratio,'region':region})
    components.sort(key=lambda c:(-c['area'],c['region']))
    regions=[]
    for component in components:
        region=component['region']
        if region not in regions:regions.append(region)
        if len(regions)>=limit:break
    if limit==0:regions=[]
    return dict(base,regions=regions,components=components[:100])
