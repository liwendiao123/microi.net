"""FOV-v1 current-HD motion ROI candidate; prior pixels schedule only, never become detections."""
import math
import cv2
import numpy as np
import person_locations as base
from motion_regions import lattice, best_region, motion_candidates

PersonDetector = base.PersonDetector
ALGORITHM = 'RFDETR-N384+FOVTiny416+YOLOX-S640-MotionROI/1'
NANO_SHA = '3fcbba0f68bad4939fdf1c38f432783b95691e2869af3be369780aa5be67abb2'
FOV_SHA = 'e5accedc4af35336e992b9383bff6d2ce65ac8ba810824319c7163a5874225d1'
S_SHA = 'c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063'
MODEL_ARTIFACTS = {'discovery':NANO_SHA, 'refiner':FOV_SHA, 'global':S_SHA}

def valid_box(box):
    return (isinstance(box,dict) and all(type(box.get(k)) in (int,float) and math.isfinite(box[k]) for k in ('x','y','w','h'))
            and box['w']>0 and box['h']>0 and box['x']<1 and box['y']<1
            and box['x']+box['w']>0 and box['y']+box['h']>0)

def overlap(a,b):
    return max(0.,min(a['x']+a['w'],b['x']+b['w'])-max(a['x'],b['x']))*max(0.,min(a['y']+a['h'],b['y']+b['h'])-max(a['y'],b['y']))

def clean_rows(rows):
    # 原检测框/分数只做有限、边界检查；搜索窗和ROI永不转换成人体框。
    out=[]
    for row in rows[:30]:
        box=row.get('box');score=row.get('score')
        if not valid_box(box) or type(score) not in (int,float) or not math.isfinite(score) or not .1<=score<=1:continue
        if box['x']<0 or box['y']<0 or box['x']+box['w']>1.00001 or box['y']+box['h']>1.00001:continue
        out.append({'box':dict(box),'score':float(score)})
    return out

def tight_region(box,width,height):
    left=max(0.,box['x']*width);top=max(0.,box['y']*height)
    right=min(float(width),(box['x']+box['w'])*width);bottom=min(float(height),(box['y']+box['h'])*height)
    # 约1/10画宽的最小当前原像素视野，避免把远人再次缩进半幅大图。
    edge=min(width,height,max(16,math.ceil(width*.10),math.ceil((right-left)*1.8),math.ceil((bottom-top)*1.4)))
    cx=(left+right)/2;cy=(top+bottom)/2
    return (max(0,min(width-edge,round(cx-edge/2))),max(0,min(height-edge,round(cy-edge/2))),edge,edge)

def more_complete(a,b):
    """只在两个本帧真框中择一；小幅补到头顶也不必等面积扩大1.8倍。"""
    aa,bb=a['box'],b['box'];common=overlap(aa,bb)
    contained=common/max(1e-9,min(aa['w']*aa['h'],bb['w']*bb['h']))
    centers=(abs(aa['x']+aa['w']/2-bb['x']-bb['w']/2)<=max(aa['w'],bb['w'])*.5
             and abs(aa['y']+aa['h']/2-bb['y']-bb['h']/2)<=max(aa['h'],bb['h'])*.5)
    if contained>=.85 and centers:
        if aa['h']>=bb['h']*.98 and aa['w']>=bb['w']*.85 and aa['w']*aa['h']>bb['w']*bb['h']*1.02:return a
        if bb['h']>=aa['h']*.98 and bb['w']>=aa['w']*.85 and bb['w']*bb['h']>aa['w']*aa['h']*1.02:return b
    return a if a['score']>=b['score'] else b

def deduplicate(rows):
    result=[]
    for row in rows:
        for i,old in enumerate(result):
            a,b=row['box'],old['box'];common=overlap(a,b)
            contained=common/max(1e-9,min(a['w']*a['h'],b['w']*b['h']))
            close=(abs(a['x']+a['w']/2-b['x']-b['w']/2)<=max(a['w'],b['w'])*.5
                   and abs(a['y']+a['h']/2-b['y']-b['h']/2)<=max(a['h'],b['h'])*.5)
            if base.box_iou(a,b)>=.45 or contained>=.85 and close:
                result[i]=more_complete(row,old);break
        else:result.append(row)
    return result[:30]

def cross_confirm(refined,coarse):
    # 新种配对只用原框IoU，不允许借旧轨的横向搜索扩窗凑上两个不同的人。
    pairs=[]
    for i,tiny in enumerate(refined):
        for j,other in enumerate(coarse):
            score=max(tiny['score'],other['score']);minimum=min(tiny['score'],other['score'])
            iou=base.box_iou(tiny['box'],other['box'])
            if score>=.6 and minimum>=.3 and iou>=.3:pairs.append((iou,score,i,j))
    used_t,used_c=set(),set();accepted=[]
    for _,_,i,j in sorted(pairs,reverse=True):
        if i in used_t or j in used_c:continue
        used_t.add(i);used_c.add(j);a,b=refined[i],coarse[j]
        # ByteTrack种子仍须来自实际>=.6的那个模型；不把其分数贴到另一低分框上。
        choices=[row for row in (a,b) if row['score']>=.6]
        selected=choices[0] if len(choices)==1 else more_complete(*choices)
        accepted.append(selected)
    return accepted,used_t,used_c

def encode_cursor(phase,head,pending,count,turn=0):
    return phase+3*(head+count*(pending+1+(count+1)*turn))

def decode_cursor(value,count):
    if type(value) is not int or not 0<=value<3*count*(count+1)*90:raise ValueError('invalid source-scoped grid cursor')
    phase=value%3;rest=value//3;head=rest%count;tail=rest//count
    return phase,head,tail%(count+1)-1,tail//(count+1)

def internal_edge(row,region,width,height):
    x,y,w,hh=region;b=row['box'];x1=b['x']*width;y1=b['y']*height;x2=(b['x']+b['w'])*width;y2=(b['y']+b['h'])*height
    return ((x>0 and x1<=x+2) or (y>0 and y1<=y+2)
            or (x+w<width and x2>=x+w-2) or (y+hh<height and y2>=y+hh-2))

def duplicates(a,b):
    aa,bb=a['box'],b['box'];common=overlap(aa,bb)
    contained=common/max(1e-9,min(aa['w']*aa['h'],bb['w']*bb['h']))
    close=(abs(aa['x']+aa['w']/2-bb['x']-bb['w']/2)<=max(aa['w'],bb['w'])*.5
           and abs(aa['y']+aa['h']/2-bb['y']-bb['h']/2)<=max(aa['h'],bb['h'])*.5)
    return base.box_iou(aa,bb)>=.45 or contained>=.85 and close

def deduplicate_current(rows):
    # Partitioning changes no score and makes no new bbox. Head/full-body preference still applies
    # between actual strong rows; lower-score duplicate rows remain association-only when no strong exists.
    strong=deduplicate([r for r in rows if r['score']>=.6])
    weak=deduplicate([r for r in rows if r['score']<.6])
    weak=[r for r in weak if not any(duplicates(r,s) for s in strong)]
    return (strong+weak)[:30]

def valid_roi_hint(value,width,height):
    return (isinstance(value,(tuple,list)) and len(value)==4 and all(type(v) is int for v in value)
            and value[0]>=0 and value[1]>=0 and value[2]>=16 and value[3]>=16
            and value[0]+value[2]<=width and value[1]+value[3]<=height)

def roi_contains(region,box,width,height):
    if not valid_roi_hint(region,width,height) or not valid_box(box):return False
    # Only the physically visible prior part can fit into a crop of the source image.
    x1=max(0.,box['x']*width);y1=max(0.,box['y']*height)
    x2=min(float(width),(box['x']+box['w'])*width);y2=min(float(height),(box['y']+box['h'])*height)
    x,y,w,h=region;epsilon=1e-4
    return x1>=x-epsilon and y1>=y-epsilon and x2<=x+w+epsilon and y2<=y+h+epsilon

def current_roi_hints(candidates,evidence,width,height):
    hints=[]
    for candidate in candidates[:30]:
        box=candidate['box'];matches=[]
        for order,item in enumerate(evidence):
            region=tuple(item['region'])
            if not roi_contains(region,box,width,height):continue
            for tiny in item['rows']:
                iou=base.box_iou(box,tiny['box'])
                if iou>=.3:matches.append((tiny['score'],iou,-order,region))
        if matches:hints.append({'box':dict(box),'region':max(matches)[3]})
    return hints

def track_detection_box(track,width,height,*,body_y_scale=1.):
    base.validate_body_y_scale(body_y_scale)
    try:box=base.decode_body_box(track.last_detection_tlwh,width,height,y_scale=body_y_scale)
    except (ValueError,TypeError,AttributeError):return None
    return box if valid_box(box) else None

def attach_roi_hints(tracker,objects,body_width,body_height,source_width,source_height,*,body_y_scale=1.):
    # This function mutates only source/generation-scoped BYTE track instances, never a global map.
    base.validate_body_y_scale(body_y_scale)
    hints=objects.get('roiHints',[])[:30];candidates=objects.get('trackCandidates',[])[:30];used=set();attached=0
    for track in tracker.tracked_stracks[:30]:
        if track.frame_id!=tracker.frame_id:continue
        box=track_detection_box(track,body_width,body_height,body_y_scale=body_y_scale)
        if box is None:continue
        if hasattr(track,'roi_hint') and not roi_contains(track.roi_hint,box,source_width,source_height):del track.roi_hint
        actual=[r for r in candidates if abs(float(track.score)-r['score'])<=1e-6 and base.box_iou(box,r['box'])>=.99999]
        if not actual:continue
        matches=[i for i,hint in enumerate(hints) if i not in used and base.box_iou(actual[0]['box'],hint['box'])>=.99999
                 and roi_contains(hint.get('region'),actual[0]['box'],source_width,source_height)]
        if matches:
            index=matches[0];track.roi_hint=tuple(hints[index]['region']);used.add(index);attached+=1
    return attached

def tracker_priors(tracker,body_width,body_height,source_width,source_height,*,body_y_scale=1.):
    base.validate_body_y_scale(body_y_scale)
    previous=[]
    for track in (tracker.tracked_stracks+tracker.lost_stracks)[:30]:
        box=base.decode_body_box(track.tlwh,body_width,body_height,y_scale=body_y_scale,clip=False)
        if box is None:continue
        box['framesSinceSeen']=max(0,int(tracker.frame_id-track.frame_id))
        hint=getattr(track,'roi_hint',None)
        if valid_roi_hint(hint,source_width,source_height):box['roiHint']=tuple(hint)
        previous.append(box)
    return previous

def spread(regions,width,height):
    remaining=list(regions);ordered=[]
    while remaining:
        if not ordered:index=0
        else:
            def distance(region):
                x,y,w,h=region;cx=(x+w/2)/width;cy=(y+h/2)/height
                return min((cx-(xx+ww/2)/width)**2+(cy-(yy+hh/2)/height)**2 for xx,yy,ww,hh in ordered)
            index=max(range(len(remaining)),key=lambda i:(distance(remaining[i]),-i))
        ordered.append(remaining.pop(index))
    return ordered

def exploration_plan(width,height):
    big=spread(lattice(width,height,.20),width,height)
    edge=spread([r for r in lattice(width,height,.15) if r[0]==0 or r[1]==0 or r[0]+r[2]==width or r[1]+r[3]==height],width,height)
    out=[]
    for i in range(max(len(big),len(edge))):
        for group in (big,edge):
            if i<len(group) and group[i] not in out:out.append(group[i])
    return out

def edge_box(box):return box['x']<=.01 or box['y']<=.01 or box['x']+box['w']>=.99 or box['y']+box['h']>=.99

def region_for(box,width,height):
    hint=box.get('roiHint')
    if roi_contains(hint,box,width,height):return tuple(hint)
    ratio=.15 if edge_box(box) else .20
    pixel=(box['x']*width,box['y']*height,box['w']*width,box['h']*height)
    region=best_region(pixel,lattice(width,height,ratio),width,height)
    x,y,w,h=region;x1,y1,bw,bh=pixel
    if x<=x1 and y<=y1 and x+w>=x1+bw and y+h>=y1+bh:return region
    return tight_region(box,width,height)

def adequate(prior,row):
    return base.adequate_body_detection(prior,row,vertical_scale=1.5)

def validate_discovery_cursor(value, width, height):
    # The count is solely from this fixed geometry, never supplied by a request.
    decode_cursor(value, len(exploration_plan(width, height)))
    return True

class RealtimePersonDetector:
    algorithm = ALGORITHM
    body_search_y_scale = 1.5
    supports_discovery = True
    supports_source_image = True
    support_source_image = True
    supports_previous_image = True
    validate_discovery_cursor = staticmethod(validate_discovery_cursor)

    def __init__(self, primary, fallback, spatial_baseline='yolox', *, refiner=None, refiner_path=None):
        if refiner is None:
            if refiner_path is None:
                raise ValueError('FOV profile requires an explicitly trusted refiner path')
            refiner = PersonDetector(refiner_path,allow_spinning=False)
        if (primary.sha256 != NANO_SHA or fallback.sha256 != S_SHA
                or refiner.sha256 != FOV_SHA or spatial_baseline != 'yolox'):
            raise ValueError('FOV profile model artifact combination is not registered')
        self.primary, self.fallback, self.refiner = primary, fallback, refiner
        self.sha256 = primary.sha256
        self.model = primary.model+'+fov-tiny416-v1-motion-roi+'+fallback.model
        self.last_diagnostics = {}

    @property
    def model_artifacts(self):
        return {'discovery':self.primary.sha256,'refiner':self.refiner.sha256,'global':self.fallback.sha256}

    def track_objects(self,image,previous,discovery_index=None,*,source_image=None,previous_image=None):
            if source_image is None:source_image=image
            bh,bw=image.shape[:2];sh,sw=source_image.shape[:2]
            if min(bh,bw,sh,sw)<16 or abs(sw/sh-bw/bh)>1e-3 or image.dtype!=np.uint8 or source_image.dtype!=np.uint8 or image.ndim!=3 or source_image.ndim!=3:raise ValueError('current HD/body mismatch')
            expected=source_image if (bh,bw)==(sh,sw) else cv2.resize(source_image,(bw,bh),interpolation=cv2.INTER_AREA)
            if not np.array_equal(expected,image):raise ValueError('body is not this current HD frame')
            previous=[dict(b) for b in previous[:30] if valid_box(b)]
            if any(type(p.get('framesSinceSeen',0)) is not int or not 0<=p.get('framesSinceSeen',0)<=100000 for p in previous):raise ValueError('invalid trusted tracker framesSinceSeen')
            rejected_hints=0
            for prior in previous:
                if 'roiHint' in prior and not valid_roi_hint(prior['roiHint'],sw,sh):prior.pop('roiHint');rejected_hints+=1
            plan=exploration_plan(sw,sh);count=len(plan);phase,head,pending,turn=decode_cursor(discovery_index,count)
            head_in,pending_in=head,pending;global_objects=self.fallback.objects(image,track_candidates=True)
            coarse=clean_rows(global_objects.get('trackCandidates',[]));strong=[r for r in coarse if r['score']>=.7]
            motion=motion_candidates(source_image,previous_image,trusted_boxes=[r['box'] for r in strong],limit=3)
            requested=[]
            def request(region,kind):
                region=tuple(region)
                if not any(e[0]==region for e in requested):requested.append((region,kind))
            shift=turn%max(1,len(previous));rotated=previous[shift:]+previous[:shift]
            coarse_covered,coarse_used_rows=base.body_associations(rotated,coarse,vertical_scale=self.body_search_y_scale)
            missing=[p for i,p in enumerate(rotated) if i not in coarse_covered]
            missing_regions=[]
            for prior in missing:
                region=region_for(prior,sw,sh)
                if region not in missing_regions:missing_regions.append(region)
            for region in missing_regions:request(region,'missingTrack')
            groups=[]
            for row in sorted((r for i,r in enumerate(coarse) if .3<=r['score']<.7 and i not in coarse_used_rows),key=lambda r:-r['score']):
                region=region_for(row['box'],sw,sh)
                match=next((entry for entry in groups if entry['region']==region),None)
                if match is None:groups.append({'region':region,'maxSourceScore':row['score'],'sourceRows':[row]})
                else:match['sourceRows'].append(row)
            guide_shift=turn%max(1,len(groups));fair_guides=groups[guide_shift:]+groups[:guide_shift]
            if fair_guides:request(fair_guides[0]['region'],'coarseS03Guide')
            if phase==0 and pending>=0:request(plan[pending],'pending');pending=-1
            for region in motion['regions']:request(region,'motion')
            # Already visible strong-S people must not starve cold people. Head refinement is phase0/spare only.
            if phase==0 and strong:request(region_for(strong[turn%len(strong)]['box'],sw,sh),'strongSRefineSpare')
            for guide in fair_guides[1:]:request(guide['region'],'coarseS03GuideSpare')
            selected=requested[:3];priority_deferred=max(0,len(requested)-3)
            # Always reserve at least one fair all-image exploration slot, including native-edge .15 views.
            explored=[];attempts=0
            while len(selected)<4 and attempts<count:
                index=head;head=(head+1)%count;attempts+=1;region=plan[index];explored.append(index)
                if not any(region==e[0] for e in selected):selected.append((region,'exploration'))
            calls={'nano':0,'globalS':1,'refiner':0};refined=[];seedable=[];roi_evidence=[];unknown=[]
            for region,kind in selected:
                calls['refiner']+=1;objects=base.regional_objects(self.refiner,source_image,region,0)
                rows=clean_rows(objects.get('trackCandidates',[]));valid=[r for r in rows if not internal_edge(r,region,sw,sh)]
                refined.extend(rows);seedable.extend(valid);index=plan.index(region) if region in plan else None
                roi_evidence.append({'region':region,'kind':kind,'gridIndex':index,'rows':rows,'seedableRows':valid})
                for row in valid:
                    if row['score']<.3 or any(base.body_search_iou(row['box'],p,vertical_scale=self.body_search_y_scale)>=.3 for p in previous):continue
                    if any(base.box_iou(row['box'],r['box'])>=.3 for r in coarse if r['score']>=.6):continue
                    unknown.append((kind=='pending',row['score'],index,row))
            refined=deduplicate_current(refined);seedable=deduplicate_current(seedable)
            # A genuine S>=.6 score can confirm current Tiny>=.3. S .32 + Tiny .78 is explicitly refused.
            confirmed_s,used_tiny,_=cross_confirm(seedable,[r for r in coarse if r['score']>=.6])
            nano_rows=[];nano_region=None;nano_reason=None
            # Recompute across every prior and every current actual coarse/Tiny row together.
            # Matching only the missing subset would let an A row, already consumed by A, hide B.
            adequacy_rows=deduplicate_current(coarse+refined)
            current_covered,current_used_rows=base.body_associations(rotated,adequacy_rows,vertical_scale=self.body_search_y_scale)
            missing_now=[p for i,p in enumerate(rotated) if i not in current_covered]
            fresh_missing=[p for p in missing_now if p.get('framesSinceSeen',0)==0]
            missing_ids={id(p) for p in missing_now}
            # Use stable caller order and a phase0 counter. Reusing turn%N would permanently starve
            # some lost priors whenever phase0 advances by3 and the lost count shares that factor.
            lost_missing=[p for p in previous if id(p) in missing_ids and p.get('framesSinceSeen',0)>0]
            lost_choice=[lost_missing[(turn//3)%len(lost_missing)]] if phase==0 and lost_missing else []
            eligible_missing=fresh_missing or lost_choice
            strong_unknown=[u for u in unknown if u[1]>=.6]
            if eligible_missing or strong_unknown or phase==0 and unknown:
                if eligible_missing:
                    nano_region=region_for(eligible_missing[0],sw,sh);nano_reason='freshMissingImmediateOneToOne' if fresh_missing else 'lostMissingPhase0OneToOne'
                else:
                    pool=strong_unknown or unknown;choices=[u for u in pool if u[0]] or pool;choices.sort(key=lambda u:-u[1]);focus=choices[turn%len(choices)][3]['box']
                    nano_region=tight_region(focus,sw,sh)
                    nano_reason='strongUnknownImmediate' if strong_unknown else 'weakUnknownPhase0'
                calls['nano']=1;objects=base.regional_objects(self.primary,source_image,nano_region,0);nano_rows=clean_rows(objects.get('trackCandidates',[]))
            confirmed_nano,_,_=cross_confirm([r for i,r in enumerate(seedable) if i not in used_tiny],nano_rows)
            candidates=strong+[r for r in coarse if r['score']<.6]+confirmed_s+confirmed_nano
            current=deduplicate_current(refined+nano_rows+[r for r in coarse if .6<=r['score']<.7])
            _,matched=base.body_associations(previous,current,vertical_scale=self.body_search_y_scale);candidates.extend(current[i] for i in sorted(matched));candidates=deduplicate_current(candidates)
            if phase!=0:
                queue=[u for u in unknown if u[2] is not None and not any(base.box_iou(u[3]['box'],r['box'])>=.3 for r in confirmed_s+confirmed_nano)]
                if queue:pending=max(queue,key=lambda u:u[1])[2]
            cursor=encode_cursor((phase+1)%3,head,pending,count,(turn+1)%90)
            self.last_diagnostics={'modelCalls':calls,'phase':phase,'view':head_in,'gridCount':count,'gridHeadAfter':head,'pendingGridBefore':pending_in,'pendingGridAfter':pending,
                'sourceSize':[sw,sh],'bodySize':[bw,bh],'previousImageUsed':previous_image is not None,'motion':motion,
                'nanoRegion':nano_region,'nanoReason':nano_reason,'refineRegions':[e[0] for e in selected],'roiEvidence':roi_evidence,'exploredIndices':explored,
                'coarseGuideGroups':groups,'coarseGuideShift':guide_shift,'coarseGuideFirstRegion':fair_guides[0]['region'] if fair_guides else None,'dedupPolicy':'actualStrongProtected-noScoreTransfer-r5',
                'coarseAdequatePriorIndices':sorted(coarse_covered),'currentAdequatePriorIndices':sorted(current_covered),'currentAdequacyUsedRows':sorted(current_used_rows),
                'missingPriorCountBeforeTiny':len(missing),'missingPriorCountAfterTiny':len(missing_now),'priorOrder':rotated,'currentAdequacyRows':adequacy_rows,
                'freshMissingPriorCount':len(fresh_missing),'lostMissingPriorCount':len(lost_missing),'lostMissingDeferredByPhase':len(lost_missing) if phase!=0 else 0,
                'validPriorROIHints':sum('roiHint' in p for p in previous),'rejectedPriorROIHints':rejected_hints,
                'plannedRois':len(requested)+1,'deferredRois':priority_deferred,'priorityRoisRequested':len(requested),'priorityRoisDeferred':priority_deferred,
                'confirmedByS06':len(confirmed_s),'confirmedByNano':len(confirmed_nano),'refinerSha256':self.refiner.sha256,
                'accuracyValidated':False,'personCountKnown':False,'phoneSourceSha256':S_SHA,'trainedTinyPhoneEvidence':False}
            return {'people':[r for r in candidates if r['score']>=.5],'trackCandidates':candidates,'phones':list(global_objects.get('phones',[]))[:30],
                    'nextDiscoveryIndex':cursor,'hybridDiagnostics':self.last_diagnostics,'roiHints':current_roi_hints(candidates,roi_evidence,sw,sh)}
