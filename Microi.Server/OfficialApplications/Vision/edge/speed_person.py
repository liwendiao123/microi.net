"""Source-HD global + at most two current Tiny416 ROIs; new policy only for exact Rect profile."""
import cv2
import numpy as np
import person_locations as base
import fov_person as current
from realtime_profiles import RECT_ALGORITHM, RECT_GLOBAL_SHA, HARDPOS_RECT_ALGORITHM, HARDPOS_REFINER_SHA

GLOBAL832_SHA='1f86e97430daf8c6f6c3ef7af48b4bcc28bbe897b0e4dab3045ae6b6d7c12159'
REFINER416_SHA='e5accedc4af35336e992b9383bff6d2ce65ac8ba810824319c7163a5874225d1'
PHONE_S_SHA='c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063'
ALGORITHM='FOVTiny832+FOVTiny416-TwoCurrentROI/1'
MODEL_ARTIFACTS={'global':GLOBAL832_SHA,'refiner':REFINER416_SHA,'phone':PHONE_S_SHA}
# Only resource identity and diagnostic labels vary; ROI/tracker policy is shared.
PROFILE_PAIRS={
    (GLOBAL832_SHA,REFINER416_SHA):(ALGORITHM,'global832'),
    (RECT_GLOBAL_SHA,REFINER416_SHA):(RECT_ALGORITHM,'globalRect'),
    (RECT_GLOBAL_SHA,HARDPOS_REFINER_SHA):(HARDPOS_RECT_ALGORITHM,'globalRect'),
}
PersonDetector=base.PersonDetector
best_region=current.best_region
attach_roi_hints=current.attach_roi_hints
tracker_priors=current.tracker_priors

def exploration_plan(width,height):
    big=current.spread(current.lattice(width,height,.20),width,height)
    edge=current.spread([r for r in current.lattice(width,height,.15)
                         if r[0]==0 or r[1]==0 or r[0]+r[2]==width or r[1]+r[3]==height],width,height)
    # 先完整覆盖较大的全图网格，再扫边缘小网格；保留原区域集合、组内顺序和有界轮转。
    out=[]
    for region in big+edge:
        if region not in out:out.append(region)
    return out

def small_far(box):return box['w']<=.04 and box['h']<=.12

def hint_has_context(region,box,width,height):
    left=max(0.,box['x']*width);top=max(0.,box['y']*height)
    right=min(float(width),(box['x']+box['w'])*width);bottom=min(float(height),(box['y']+box['h'])*height)
    half_width=(right-left)/2;half_height=(bottom-top)/2
    x,y,w,h=region
    # 只保留仍有半个人体可见宽/高上下文的裁图；原图边界之外没有像素，贴源图边的方向不设此要求。
    return ((x==0 or left-x>=half_width) and (x+w==width or x+w-right>=half_width)
            and (y==0 or top-y>=half_height) and (y+h==height or y+h-bottom>=half_height))

def tight_proposal_region(box,width,height,*,preserve_broad_hint=False):
    region=current.tight_region(box,width,height)
    hint=box.get('roiHint')
    # 仅固定HP07的当前远人维护保留有真实NN支持的宽视野；不扩大其它路径或复检次数。
    if (current.valid_roi_hint(hint,width,height)
            and (tuple(hint[2:])==tuple(region[2:]) or preserve_broad_hint is True and hint[2]>=region[2] and hint[3]>=region[3])
            and current.roi_contains(hint,box,width,height) and hint_has_context(hint,box,width,height)):return tuple(hint)
    return tuple(region)

class HorizontalFlipView:
    def __init__(self,detector):self.detector=detector
    def objects(self,image,*,track_candidates=False):
        # 只对本帧真实ROI水平镜像，不复用旧像素；原80类模型/原阈值输出后把框反映回同一ROI。
        located=self.detector.objects(np.ascontiguousarray(image[:,::-1]),track_candidates=track_candidates)
        return {key:[{**row,'box':{**row['box'],'x':1-(row['box']['x']+row['box']['w'])}} for row in located.get(key,[])]
                for key in ('people','phones','trackCandidates')}

def remaining_fresh_far(previous,fresh_far_indices,current_rows):
    # 所有旧轨与本帧真实当前框一对一匹配，不能让已覆盖A的当前框再次证明B已覆盖。
    covered,_=base.body_associations(previous,current.deduplicate_current(current_rows),vertical_scale=1.5)
    return [previous[i] for i in fresh_far_indices if i not in covered]

def roi_context_margin(region,box,width,height):
    # Compare original-pixel context, not detector confidence: worst non-source-edge
    # side margin in visible-body width/height units. A legal source edge is exempt.
    # A valid ROI may clip this prior; its negative margin is worse context, not invalid data.
    if not current.valid_roi_hint(region,width,height) or not current.valid_box(box):return None
    x,y,w,h=region;left=max(0.,box['x']*width);top=max(0.,box['y']*height)
    right=min(float(width),(box['x']+box['w'])*width);bottom=min(float(height),(box['y']+box['h'])*height)
    bw,bh=right-left,bottom-top
    if bw<=0 or bh<=0:return None
    return min((left-x)/bw if x>0 else float('inf'),(x+w-right)/bw if x+w<width else float('inf'),
               (top-y)/bh if y>0 else float('inf'),(y+h-bottom)/bh if y+h<height else float('inf'))

def mirror_preserves_context(first,second,missing,width,height):
    if not missing or not all(current.roi_contains(first,prior,width,height) for prior in missing):return False
    margins=[(roi_context_margin(first,prior,width,height),roi_context_margin(second,prior,width,height)) for prior in missing]
    return bool(margins) and all(a is not None and b is not None and a>=b for a,b in margins)

def hint_association_only_candidates(previous,actual,matched,evidence,already,width,height,*,min_score=.5):
    # 原profile默认仍>=.5；唯一HP07组合可把本帧原分>=.1的非内部边真框交给原BYTE弱关联。
    # hint仅限来源上下文；不改NN框/分数、原BYTE阈值或新生资格。
    if type(min_score) not in (int,float) or min_score not in (.1,.5):raise ValueError('Unregistered hint-only admission floor')
    usable=[(row,item['region']) for item in evidence for row in item['seedableRows'] if row['score']>=min_score]
    def same(a,b):return a['score']==b['score'] and all(a['box'][key]==b['box'][key] for key in ('x','y','w','h'))
    def intersects(a,b):return max(a[0],b[0])<min(a[0]+a[2],b[0]+b[2]) and max(a[1],b[1])<min(a[1]+a[3],b[1]+b[3])
    return [row for index,row in enumerate(actual) if index not in matched and row['score']>=min_score
            and not any(same(row,existing) for existing in already)
            and any(same(row,raw) and any(current.roi_contains(prior.get('roiHint'),row['box'],width,height)
                    and intersects(prior['roiHint'],region) for prior in previous) for raw,region in usable)]

def seed_eligible_candidates(candidates,global_rows,roi_seeds):
    # 关联候选保留本帧原框原分；只有精确同一框/分的全图强证据或可种新ROI能授予资格，不能按IoU借用另一框。
    sources=[row for row in global_rows if row['score']>=.6]+roi_seeds
    return [{**row,'seedEligible':any(row['score']==source['score'] and
             all(row['box'][key]==source['box'][key] for key in ('x','y','w','h')) for source in sources)} for row in candidates]

class RealtimePersonDetector:
    algorithm=ALGORITHM
    body_search_y_scale=1.5
    supports_discovery=True
    supports_source_image=True
    support_source_image=True
    supports_previous_image=True
    raw_source_inference=True
    requires_seed_eligibility=True
    # 旧832保持原BYTE融合与双ROI；新矩形profile才显式启用有界镜像和仅几何body关联。
    uses_narrow_tta=False
    body_score_fusion=True

    def __init__(self,primary,fallback,spatial_baseline='yolox',*,refiner=None,refiner_path=None):
        if primary.sha256 not in {pair[0] for pair in PROFILE_PAIRS} or fallback.sha256!=PHONE_S_SHA or spatial_baseline!='yolox':raise ValueError('Frozen fast global/phone combination refused')
        if refiner is None:
            if refiner_path is None:raise ValueError('explicit trusted416 refiner path required')
            refiner=PersonDetector(refiner_path,allow_spinning=False)
        profile=PROFILE_PAIRS.get((primary.sha256,refiner.sha256))
        if profile is None:raise ValueError('Unregistered exact global/refiner pair refused')
        self.primary,self.refiner,self.fallback=primary,refiner,fallback
        self.algorithm,self._global_label=profile
        self.rect_policy_opt_in=(self.algorithm in {RECT_ALGORITHM,HARDPOS_RECT_ALGORITHM} and primary.sha256==RECT_GLOBAL_SHA)
        self.uses_narrow_tta=self.rect_policy_opt_in
        self.body_score_fusion=not self.rect_policy_opt_in
        self.sha256=primary.sha256;self.model=primary.model+('+hardpositive150-exp02-two-current416-ROI;S640-phone-only' if self.algorithm==HARDPOS_RECT_ALGORITHM else '+two-current416-ROI;S640-phone-only')
        self.last_diagnostics={}

    @property
    def model_artifacts(self):return {'global':self.primary.sha256,'refiner':self.refiner.sha256,'phone':self.fallback.sha256}

    @staticmethod
    def validate_discovery_cursor(value,width,height):
        current.decode_cursor(value,len(exploration_plan(width,height)));return True

    def track_objects(self,image,previous,discovery_index=None,*,source_image=None,previous_image=None):
        source=image if source_image is None else source_image
        if not isinstance(source,np.ndarray) or source.dtype!=np.uint8 or source.ndim!=3 or source.shape[2]!=3 or min(source.shape[:2])<16:raise ValueError('current original BGR source required')
        sh,sw=source.shape[:2]
        if not isinstance(image,np.ndarray) or image.dtype!=np.uint8 or image.ndim!=3 or image.shape[2]!=3 or min(image.shape[:2])<16 or abs(image.shape[1]/image.shape[0]-sw/sh)>1e-3:raise ValueError('body/source dimensions mismatch')
        previous=[dict(p) for p in previous[:30] if current.valid_box(p)]
        for prior in previous:
            if type(prior.get('framesSinceSeen',0)) is not int or not 0<=prior.get('framesSinceSeen',0)<=100000:raise ValueError('invalid trusted freshness')
            if 'roiHint' in prior and not current.valid_roi_hint(prior['roiHint'],sw,sh):prior.pop('roiHint')
        plan=exploration_plan(sw,sh);count=len(plan);phase,head,_,turn=current.decode_cursor(discovery_index,count)
        global_objects=self.primary.objects(source,track_candidates=True)
        global_rows=current.clean_rows(global_objects.get('trackCandidates',[]))
        strong_global=[r for r in global_rows if r['score']>=.6]
        # 极弱全图框仍保留给原BYTE关联，但不能省掉当前ROI复检；映回原索引，避免后续guide错配。
        coverage_indices=[i for i,row in enumerate(global_rows) if row['score']>=.2]
        covered,coverage_used=base.body_associations(previous,[global_rows[i] for i in coverage_indices],vertical_scale=1.5)
        used_rows={coverage_indices[i] for i in coverage_used}
        missing=[p for i,p in enumerate(previous) if i not in covered]
        fresh_far_indices=[i for i,p in enumerate(previous) if i not in covered and p.get('framesSinceSeen',0)==0 and small_far(p)]
        fresh_far=[previous[i] for i in fresh_far_indices]
        fresh_other=[p for p in missing if p.get('framesSinceSeen',0)==0 and not small_far(p)]
        lost=[p for p in missing if p.get('framesSinceSeen',0)>0]
        requests=[]
        def request(region,kind):
            region=tuple(region)
            if not any(r['region']==region for r in requests):requests.append({'region':region,'kind':kind})
        for group,label in ((fresh_far,'freshMissingFar'),(fresh_other,'freshMissingOther')):
            offset=turn%max(1,len(group));rotated=group[offset:]+group[:offset]
            for prior in rotated:request(tight_proposal_region(prior,sw,sh,preserve_broad_hint=self.algorithm==HARDPOS_RECT_ALGORITHM) if label=='freshMissingFar' else current.region_for(prior,sw,sh),label)
        if phase==0 and lost:request(current.region_for(lost[(turn//3)%len(lost)],sw,sh),'lostMissingPhase0')
        guide_groups=[]
        for i,row in enumerate(global_rows):
            if i in used_rows or row['score']>=.6:continue
            region=tight_proposal_region(row['box'],sw,sh)
            if region not in guide_groups:guide_groups.append(region)
        guide_offset=turn%max(1,len(guide_groups));guide_groups=guide_groups[guide_offset:]+guide_groups[:guide_offset]
        motion=current.motion_candidates(source,previous_image,trusted_boxes=[r['box'] for r in strong_global],limit=3)
        guide=[(r,self._global_label.replace('global','current')+'WeakGuide') for r in guide_groups]
        moving=[(tuple(r),'currentMotion') for r in motion['regions']]
        # Alternate guide/motion first position using only this source-scoped turn, not media IDs.
        first,second=(guide,moving) if turn%2==0 else (moving,guide)
        for i in range(max(len(first),len(second))):
            for group in (first,second):
                if i<len(group):request(*group[i])
        # Missing far may occupy both slots; otherwise one fair all-image slot is mandatory.
        priority_limit=2 if fresh_far else 1
        selected=[dict(r) for r in requests[:priority_limit]];priority_deferred=max(0,len(requests)-priority_limit)
        explored=[];attempts=0
        while len(selected)<2 and attempts<count:
            index=head;head=(head+1)%count;attempts+=1;region=tuple(plan[index]);explored.append(index)
            if not any(r['region']==region for r in selected):selected.append({'region':region,'kind':'fairExploration','gridIndex':index})
        evidence=[];refined=[];flip_replacement=None
        for index,item in enumerate(selected):
            region=item['region'];refiner=HorizontalFlipView(self.refiner) if item.get('horizontalFlip',False) else self.refiner
            objects=base.regional_objects(refiner,source,region,0)
            rows=current.clean_rows(objects.get('trackCandidates',[]));seedable=[r for r in rows if not current.internal_edge(r,region,sw,sh)]
            refined.extend(rows);evidence.append({**item,'rows':rows,'seedableRows':seedable})
            if self.rect_policy_opt_in and index==0 and fresh_far_indices and len(selected)>1 and selected[1]['kind']=='freshMissingFar':
                missing_now=remaining_fresh_far(previous,fresh_far_indices,[global_rows[i] for i in coverage_indices]+refined)
                if (missing_now and all(current.roi_contains(region,prior,sw,sh) for prior in missing_now)
                        and mirror_preserves_context(region,selected[1]['region'],missing_now,sw,sh)):
                    # 只替换另一块旧远人维护ROI，不牺牲原motion/fair发现上下文；仍不增加第二次调用预算。
                    flip_replacement={'originalSecond':dict(selected[1]),'remainingFreshFarCount':len(missing_now)}
                    selected[1]={'region':region,'kind':'freshMissingFarHorizontalFlip','horizontalFlip':True}
        # Standard full80 class competition and actual score>=.6 now seed directly; no Nano/weak-score borrowing.
        roi_seeds=[r for e in evidence for r in e['seedableRows'] if r['score']>=.6]
        candidates=global_rows+roi_seeds
        actual=current.deduplicate_current(refined)
        _,matched=base.body_associations(previous,actual,vertical_scale=1.5)
        candidates.extend(actual[i] for i in sorted(matched))
        # 只给显式矩形profile保留当前ROI的非截边弱框；hint仅证明来源上下文，最终关联与新生资格仍由BYTE承担。
        hint_score=.1 if (self.algorithm==HARDPOS_RECT_ALGORITHM and self.model_artifacts==
            {'global':RECT_GLOBAL_SHA,'refiner':HARDPOS_REFINER_SHA,'phone':PHONE_S_SHA}) else .5
        hint_only=hint_association_only_candidates(previous,actual,matched,evidence,candidates,sw,sh,min_score=hint_score) if self.rect_policy_opt_in else []
        candidates.extend(hint_only);candidates=current.deduplicate_current(candidates)
        candidates=seed_eligible_candidates(candidates,global_rows,roi_seeds)
        cursor=current.encode_cursor((phase+1)%3,head,-1,count,(turn+1)%90)
        self.last_diagnostics={'modelCalls':{self._global_label:1,'roi416':len(selected),'phoneSBody':0},'phase':phase,'turn':turn,
            'sourceSize':[sw,sh],'bodySize':[image.shape[1],image.shape[0]],'bodyImageUsedForInference':source_image is None,
            'missingPriorCount':len(missing),'freshMissingFarCount':len(fresh_far),'freshMissingOtherCount':len(fresh_other),'lostMissingCount':len(lost),
            'guideRegions':guide_groups,'motion':motion,'refineRegions':[r['region'] for r in selected],'roiEvidence':evidence,
            self._global_label+'Rows':global_rows,
            'priorityRoisRequested':len(requests),'priorityRoisDeferred':priority_deferred,'deferredRois':priority_deferred,'exploredIndices':explored,
            'fairSlotRequired':not bool(fresh_far),'personCountKnown':False,'accuracyValidated':False,
            'bodySeedThreshold':.6,'phoneSourceSha256':PHONE_S_SHA,'phoneInference':'SeparateExistingLowFrequencyNotExercisedInBodyBenchmark'}
        if self.rect_policy_opt_in:
            self.last_diagnostics.update(hintAssociationOnlyRows=hint_only,hintAssociationOnlyNewSeedAllowed=False,hintAssociationOnlyMinScore=hint_score,
                roiHorizontalFlipCalls=sum(bool(e.get('horizontalFlip',False)) for e in evidence),flipReplacement=flip_replacement)
        return {'people':[r for r in candidates if r['score']>=.5],'trackCandidates':candidates,'phones':[],
            'nextDiscoveryIndex':cursor,'hybridDiagnostics':self.last_diagnostics,
            'roiHints':current.current_roi_hints(candidates,evidence,sw,sh)}
