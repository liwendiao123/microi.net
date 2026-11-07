def infer_image(encoded):
    image=decode_image(encoded);h,w=image.shape[:2]
    result=infer_pixels(image)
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
