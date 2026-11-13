<template>
  <section class="monitor" data-testid="video-monitor" :data-source="source" :data-access-mode="publicMode?'public-trial':'authenticated'" :data-frame-sequence="publicFrame?.sequence??''" :data-frame-time="publicFrame?.sourceTime??''" :data-frame-image-sha256="publicFrame?.imageSha256||''" :data-frame-continuity="publicFrame?.result?.tracking?.continuity||'Unknown'" :data-frame-people-count="publicMode?currentPeopleCount??'Unknown':''" :class="{'is-live':running}">
    <div class="toolbar">
      <div class="source-switch" role="group" aria-label="视频来源">
        <button type="button" :aria-pressed="source==='File'" @click="source='File'"><VisionIcon name="video"/><span>录像文件</span></button>
        <button type="button" :aria-pressed="source==='Camera'" @click="source='Camera'"><VisionIcon name="camera"/><span>手机摄像头</span></button>
        <button type="button" :aria-pressed="source==='Gateway'" @click="publicMode?requestLogin():source='Gateway'"><VisionIcon name="scan"/><span>监控视频流</span></button>
      </div>
      <div class="source-actions">
        <template v-if="source==='File'"><button class="source-button" @click="publicMode?requestLogin():fileInput?.click()" :disabled="uploading"><VisionIcon name="upload"/>{{uploading?'准备中':'上传录像'}}</button><button class="icon-button library-trigger" @click="loadLibrary" aria-label="录像库" title="录像库"><VisionIcon name="archive"/></button></template>
        <button v-if="source==='Camera'" class="source-button" @click="toggleCamera" :disabled="cameraBusy"><VisionIcon name="camera"/>{{cameraBusy?'正在连接':camera?'关闭摄像头':'打开摄像头'}}</button>
        <button v-if="source==='Camera'" class="icon-button camera-switch" @click="switchCamera" :disabled="cameraBusy" aria-label="切换前后摄像头" :title="cameraFacing==='environment'?'切换到前置摄像头':'切换到后置摄像头'"><VisionIcon name="switchCamera"/></button>
        <template v-if="source==='Gateway'"><select v-if="registeredStreams.length" v-model="registeredStream" aria-label="已登记监控源"><option v-for="s in registeredStreams" :key="s.id" :value="s.id">{{s.name}}</option></select><button @click="openGateway">连接监控</button></template>
        <button v-if="uploading" @click="cancelUpload">取消上传</button>
      </div>
      <div class="run-actions"><button class="primary start-button" @click="running?pause():start()" :disabled="!ready||uploading" :aria-label="running?'暂停识别':'开启识别'"><VisionIcon :name="running?'pause':'play'"/><span class="mci-action-copy">{{running?'暂停识别':'开启识别'}}</span><span class="mci-action-short" aria-hidden="true">{{running?'暂停':'识别'}}</span></button><button class="settings-trigger" @click="settings=!settings" aria-label="服务设置" title="服务连接与巡检设置" :aria-expanded="settings"><VisionIcon name="settings"/>服务设置</button></div>
      <input ref="fileInput" type="file" accept="video/*,.dav,.ps" hidden @change="chooseFile" />
    </div>
    <div v-if="error||uploading||playbackBlocked||(publicMode&&!ready&&serviceChecking)" class="notice" :class="{error}" role="status"><VisionIcon name="info"/><span>{{error||(publicMode&&!ready&&serviceChecking?publicBootstrapHint:message)}}</span><button v-if="publicMode&&serviceError" @click="bootstrapPublic" :disabled="serviceChecking" aria-label="重试公开试用连接">重试连接</button><button v-if="error" class="icon-button" @click="error=''" aria-label="关闭提示"><VisionIcon name="close"/></button></div>
    <div v-if="samplingState==='WaitingForNode'" class="notice" role="status"><VisionIcon name="info"/><span>历史统计等待上一任务，当前无新增有效观测；节点空闲后自动续采。</span></div>
    <section v-if="library" class="media-library" aria-label="录像库" :aria-busy="libraryLoading"><header><strong>我的录像</strong><button @click="closeLibrary" aria-label="关闭录像库">×</button></header><p v-if="libraryError" class="notice error" role="status">{{libraryError}}</p><p v-else-if="libraryLoading" role="status">正在读取我的录像…</p><p v-else-if="!mediaLibrary.length" class="empty-small">暂无我的录像；可通过“示例”查看已授权监控。</p><div v-for="a in mediaLibrary" :key="a.id"><strong>{{a.name}}</strong><span>{{a.status==='Ready'?'可播放':a.status==='Processing'?'正在准备':a.status==='Receiving'?'未完成上传':'准备失败'}} · {{duration(a.duration)}}</span><button @click="openAsset(a.id)" :disabled="a.status!=='Ready'">播放</button><button v-if="a.status==='Receiving'" @click="cancelAsset(a.id)">取消未完成上传</button><button v-else class="quiet" @click="deleteAsset(a.id)" :disabled="a.status==='Processing'">删除</button></div><details @toggle="loadImports" :aria-busy="importsLoading"><summary>本机登记录像（管理员）</summary><p v-if="importError" class="notice error" role="status">{{importError}}</p><p v-else-if="importsLoading" role="status">正在读取登记录像…</p><p v-else-if="importsLoaded&&!importedMedia.length" class="empty-small">暂无登记录像</p><div v-for="a in importedMedia" :key="a.key"><strong>{{a.name}}</strong><button @click="importAsset(a.key)">载入</button></div></details></section>

    <div class="workspace">
      <div class="viewer" :class="{expanded}">
        <div class="viewer-heading"><div><span class="mci-feed-code" aria-hidden="true">{{source==='Camera'?'CAM':source==='File'?'REC':'NET'}}</span><span class="feed-dot" :class="{active:running&&serverOnline}"></span><strong>{{publicMode||realtimeActive?publicHeading:fileFrameMode?nativeDisplayTitle:timelineWaiting?'等待原时刻分析':analysisHolding?'分析当前画面':running?(remoteMedia&&!currentFrameFresh?(quickFaces.length?'人脸定位 · 人员分析中':'等待人员分析'):serverOnline?'识别中':'正在连接'):ready?'画面就绪':'待接入画面'}}</strong><select v-if="stationZones.length>1" v-model="selectedZone" class="station-select" aria-label="统计工位"><option v-for="z in stationZones" :key="z.id" :value="z.id">{{z.name}}</option></select><small v-else>{{activeZone?.name||'全画面'}}</small></div><div class="viewer-tools"><button v-if="exampleVideos.length" class="station-button" @click="examplesOpen=true" aria-label="示例监控"><VisionIcon name="video"/>示例</button><button @click="beginDrawing" :disabled="!ready" class="station-button"><VisionIcon name="scan"/>{{drawing?'取消画区':'设置工位'}}</button></div></div>
        <div ref="stage" class="stage" :class="{drawing,'server-tracking-stage':trackingDisplay||fileFramePicture||publicPicture}" @pointerdown="drawPoint" @pointermove="moveDraw" @pointerup="endDraw" @pointercancel="endDraw">
          <video :key="videoElementEpoch" ref="video" crossorigin="anonymous" playsinline webkit-playsinline muted preload="metadata" @loadedmetadata="onMetadata" @seeking="onTrackingSeeking" @seeked="onSeek" @pause="onVideoPause" @play="onVideoPlay" @ended="onVideoEnded" @error="mediaError" @timeupdate="onVideoTimeUpdate" />
          <canvas ref="trackingCanvas" v-show="trackingDisplay||fileFramePicture||publicPicture" class="tracking-picture" :style="overlayStyle" :data-capture-interval-ms="trackingState.captureIntervalMs" :data-http-per-frame-ms="trackingState.httpPerFrameMs" :data-capture-work-ms="trackingState.captureWorkMs" :data-capture-pts-gap-ms="trackingState.capturePtsGapMs" :data-buffered-frames="trackingState.bufferedFrames" :data-queued-frames="trackingState.queuedFrames" :data-ready-frames="trackingState.readyFrames" :data-continuity="trackingState.continuity" :data-admission-reserve-ms="trackingState.admissionReserveMs" :data-deadline-dropped-frames="trackingState.deadlineDroppedFrames" :data-admission-probe="trackingState.admissionProbe" aria-label="服务端当前原帧同步分析画面"/>
          <div class="camera-vignette"></div><div class="scan-frame"><i></i><i></i><i></i><i></i></div>
          <div v-if="ready" class="video-hud"><span class="hud-state" :class="{absent:livePresence==='无人',unknown:livePresence!=='有人'&&livePresence!=='无人'}"><i></i>{{livePresence}}</span><span>{{currentPeopleCount===null?'—':currentPeopleCount}}{{publicMode?(realtimeActive||publicFrame?.result?.tracking?.personCountKnown===false) && currentPeopleCount!==null?'+':'':fileFrameMode?!nativeFileRows.complete && currentPeopleCount!==null?'+':'':serverTrackingMode?!trackingRows.complete && currentPeopleCount!==null?'+':'':liveFollow&&!liveFollow.complete?'+':''}} 人</span><span v-if="publicMode||realtimeActive" class="hud-engine">{{realtimeActive?'高清播放 · 服务器识别':publicPicture?'原帧候选':'画面预览 · 待判断'}}<template v-if="publicFrame"> · {{duration(publicFrame.sourceTime)}}</template></span><span v-else-if="fileFrameMode" class="hud-engine">原帧分析 · {{nativeFileFrame?duration(nativeFileFrame.actualTime):'等待画面'}}<span v-if="running&&nativeFileState.status!=='Presented'"> · {{nativeDisplayTitle}}</span></span><span v-else-if="trackingDisplay" class="hud-engine">延迟同步 · {{Math.round(trackingState.captureIntervalMs||minimumCaptureIntervalMs)}}ms/帧<span v-if="trackingState.continuity==='Unknown'"> · 连续覆盖待判断</span><span v-if="trackingFrame"> · {{duration(trackingFrame.time)}}</span></span><span v-else-if="remoteMedia&&timelineWaiting" class="hud-engine" role="status" :title="timelineMessage">等待连续分析</span><span v-else-if="remoteMedia&&historySummary" class="hud-engine">历史结果</span><span v-if="liveFollow" class="hud-engine">图像跟随 · 等待新帧复核</span><span v-if="!publicMode&&mobileLowHeat&&!fileFrameMode&&!serverTrackingMode" class="hud-engine">{{serverOnline?'低热服务器识别 · 连续跟随待节点升级':'等待识别服务 · 低热模式'}}</span></div>
          <svg v-if="ready" class="overlay" :style="overlayStyle" :viewBox="`0 0 ${svgSize.w} ${svgSize.h}`" preserveAspectRatio="none" aria-label="识别框与指定区域">
            <g v-for="zone in rules.zones.filter(z=>!z.automatic)" :key="zone.id"><polygon :points="pointString(zone.points)" class="zone"/><text :x="(zone.points[0]?.x||0)*svgSize.w+labelScale*8" :y="Math.max(labelScale*22,(zone.points[0]?.y||0)*svgSize.h+labelScale*22)" :font-size="labelScale*13">{{zone.name}}</text></g>
            <polygon v-if="draft.length>1" :points="pointString(draft)" class="draft"/>
            <circle v-if="draft.length===1" :cx="(draft[0]?.x||0)*svgSize.w" :cy="(draft[0]?.y||0)*svgSize.h" :r="labelScale*5" class="draw-anchor"/>
            <g v-for="person in visiblePeople" :key="person.id" class="person-track" :class="{risk:person.phoneUse===true||person.helmet===false||person.helmetCandidate?.state==='NoHelmet','face-track':person.visualFollowed?person.displayFaceVerified===true:!!person.faceBox,'visual-followed':person.visualFollowed}">
              <rect :x="person.displayBox.x*svgSize.w" :y="person.displayBox.y*svgSize.h" :width="person.displayBox.w*svgSize.w" :height="person.displayBox.h*svgSize.h" class="person"/>
              <path :d="cornerPath(person.displayBox)" class="target-corners"/>
              <rect v-if="person.helmetCandidate?.headBox" :x="person.helmetCandidate.headBox.x*svgSize.w" :y="person.helmetCandidate.headBox.y*svgSize.h" :width="person.helmetCandidate.headBox.w*svgSize.w" :height="person.helmetCandidate.headBox.h*svgSize.h" class="helmet-head" aria-label="本原帧安全帽候选位置"/>
              <rect :x="labelPosition(person.displayBox).x" :y="labelPosition(person.displayBox).y" :width="Math.min(svgSize.w,labelScale*(personLabel(person).length*8+22))" :height="labelScale*25" rx="4" class="person-label"/>
              <text :x="labelPosition(person.displayBox).x+labelScale*9" :y="labelPosition(person.displayBox).y+labelScale*17" :font-size="labelScale*13">{{personLabel(person)}}</text>
            </g>
            <g v-for="face in quickFaces" :key="face.id" class="person-track face-track" aria-label="仅人脸定位，不代表员工身份">
              <rect :x="face.displayBox.x*svgSize.w" :y="face.displayBox.y*svgSize.h" :width="face.displayBox.w*svgSize.w" :height="face.displayBox.h*svgSize.h" class="person"/>
              <path :d="cornerPath(face.displayBox)" class="target-corners"/>
              <text :x="labelPosition(face.displayBox).x+labelScale*6" :y="labelPosition(face.displayBox).y+labelScale*17" :font-size="labelScale*13">{{face.subjectName||'人脸'}}</text>
            </g>
            <g v-for="(head,index) in unassociatedHelmetHeads" :key="'head-'+index" class="helmet-unassociated" :class="{bare:head.state==='NoHelmet'}" aria-label="头部候选，人员关联待确认"><rect :x="head.box.x*svgSize.w" :y="head.box.y*svgSize.h" :width="head.box.w*svgSize.w" :height="head.box.h*svgSize.h" class="helmet-head"/><text :x="head.box.x*svgSize.w" :y="Math.max(labelScale*14,head.box.y*svgSize.h-labelScale*5)" :font-size="labelScale*11">{{head.state==='NoHelmet'?'疑似裸头':'疑似帽'}} {{(head.score*100).toFixed(0)}}% · 待关联</text></g>
            <g v-for="e in reviewAnnotations" :key="e.key"><rect :x="e.box.x*svgSize.w" :y="e.box.y*svgSize.h" :width="e.box.w*svgSize.w" :height="e.box.h*svgSize.h" class="review-box"/><text :x="e.box.x*svgSize.w" :y="Math.max(labelScale*20,e.box.y*svgSize.h-labelScale*7)" :font-size="labelScale*14">{{eventName(e.kind)}}</text></g>
          </svg>
          <div v-if="fileFramePicture&&!nativeFileFrame" class="analysis-status" role="status"><VisionIcon name="scan"/><div><strong>{{nativeDisplayTitle}}</strong><small>{{nativeFileState.error||'正在读取登记录像原帧；完成后同时显示画面和识别框。'}}</small></div></div>
          <div v-if="trackingDisplay&&!trackingFrame" class="analysis-status" role="status"><VisionIcon name="scan"/><div><strong>{{trackingState.status==='Unavailable'?'同步画面暂不可用':'等待当前原帧'}}</strong><small>每次只显示服务端已返回的同一张画面，不沿用旧框。</small></div></div>
          <div v-if="!realtimeActive&&!fileFrameMode&&!serverTrackingMode&&remoteMedia&&running&&!currentFrameFresh" class="analysis-status" role="status"><VisionIcon name="scan"/><div><strong>{{timelineWaiting?'等待同步识别画面':'视频播放中 · 后台识别'}}</strong><small>{{timelineMessage||'正在识别首帧；尚未分析到的画面不显示旧框。'}}</small></div><button v-if="timelineProgress.acceptedCount>0&&!accuracyPlayback" @click="showAnalyzedFrame">看识别画面</button></div>
          <button v-if="helmetHistory&&!fileFrameMode" class="helmet-history" @click="helmetHistoryOpen=true" aria-label="查看历史安全帽候选"><VisionIcon name="helmet"/><span><b>历史安全帽 · {{duration(helmetHistory.sourceTime)}}</b><small>{{helmetHistoryMetric.value}} · {{helmetHistoryMetric.detail}}</small></span><em>{{helmetHistory.viewable?'查看原帧':'原帧已释放'}} ↗</em></button>
          <div v-if="!ready" class="empty"><VisionIcon :name="source==='Camera'?'camera':'video'"/><strong>{{source==='Camera'?'打开摄像头，开始巡检':source==='Gateway'?'连接车间监控':publicMode?'选择公开示例，开始试用':'上传一段录像，开始巡检'}}</strong><p>默认识别全画面 · 人脸优先跟随</p><button v-if="exampleVideos.length" class="demo-button" @click="examplesOpen=true"><VisionIcon name="play"/>体验示例监控</button></div>
        </div>
        <div v-if="drawing" class="draw-actions"><span>{{draft.length===4?'工位已框选，点击“应用工位”':draft.length===1?'再点一个对角，或拖动框选':'拖动框选；手机也可点选两个对角'}}</span><button class="primary" @click="finishZone" :disabled="draft.length<3">应用工位</button><button @click="draft=[];drawAnchor=null">重画</button><button @click="drawing=false;draft=[]">取消</button></div>
        <div class="playback-controls" aria-label="视频播放控制"><button v-if="publicMode&&source==='File'" @click="togglePublicAccuracy" :aria-pressed="publicAccurate" aria-label="逐帧检查模式" :title="publicAccurate?'原帧检查：等待识别后步进；点击恢复连续播放':'高清连续播放；点击逐帧检查同张送检图像'">{{publicAccurate?'逐帧检查':'连续播放'}}</button><button v-if="remoteMedia&&!fileFrameMode&&!serverTrackingMode" @click="accuracyPlayback=!accuracyPlayback" :aria-pressed="accuracyPlayback" aria-label="准确率优先播放" :title="accuracyPlayback?'等待连续原帧分析；点击切换流畅预览':'未覆盖时段为未知，不计统计；点击切换准确率优先'">{{accuracyPlayback?'准确优先':'流畅预览'}}</button><button @click="togglePlayback" :disabled="!ready||drawing" :aria-label="playing||timelineWaiting?'暂停播放':'播放视频'"><VisionIcon :name="playing||timelineWaiting?'pause':'play'"/><span>{{playing||timelineWaiting?'暂停':'播放'}}</span></button><input v-if="source==='File'" type="range" min="0" :max="mediaDuration||1" step="0.1" :value="seekPosition" @pointerdown="beginScrub" @input="previewScrub" @pointerup="scrub" @pointercancel="cancelScrub" @change="scrub" aria-label="录像进度" :disabled="!ready||drawing"/><span>{{duration(seekPosition)}}<template v-if="source==='File'"> / {{duration(mediaDuration)}}</template></span><button v-if="publicMode&&source==='File'&&publicExampleId" @click="recoverPublicPlayback()" :disabled="mediaRecovering" aria-label="恢复录像画面" title="按当前进度重新载入解码器，不改变暂停意图">{{mediaRecovering?'正在恢复':'恢复画面'}}</button><button @click="expanded=!expanded;nextTick(fit)" :aria-label="expanded?'退出大画面':'展开大画面'"><VisionIcon name="expand"/><span>{{expanded?'收起':'大画面'}}</span></button></div>

      </div>

      <aside class="results" aria-label="当前巡检读数">
        <header class="section-head"><h2>巡检概览</h2><span class="live-label">{{publicMode?'原帧候选':running?'实时更新':'本次巡检'}}</span></header>
        <div class="priority-metrics">
          <article class="metric presence" :class="{alert:stationPresence==='离岗','mci-present':stationPresence==='在岗'}"><VisionIcon class="metric-icon" name="people"/><div><span>工位状态</span><strong>{{stationPresence}}</strong><small>{{currentPeopleCount===null?'等待有效画面':`画面 ${currentPeopleCount} 人`}}</small></div></article>
          <article class="metric attendance"><VisionIcon class="metric-icon" name="chart"/><div><span>{{activeZone?.metricKind==='EmployeeAttendance'?'历史在岗率':'历史占用率'}}</span><strong>{{percent(activeZone?.attendance)}}</strong><small :title="occupancyDetail">有效观测 · 覆盖 {{percent(displayResult?.coverage)}}</small></div><svg v-if="typeof activeZone?.attendance==='number'&&Number.isFinite(activeZone.attendance)" class="attendance-ring" viewBox="0 0 60 60" aria-hidden="true"><circle cx="30" cy="30" r="24"/><circle cx="30" cy="30" r="24" :stroke-dasharray="`${Math.max(0,Math.min(1,activeZone.attendance))*151} 151`"/></svg></article>
          <article class="metric" :class="{alert:behaviorMetric('phoneUse').count>0}"><VisionIcon class="metric-icon" name="phone"/><div><span>玩手机</span><strong>{{behaviorMetric('phoneUse').value}}</strong><small>{{behaviorMetric('phoneUse').detail}}</small></div></article>
          <article class="metric" :class="{alert:behaviorMetric('helmet').count>0}"><VisionIcon class="metric-icon" name="helmet"/><div><span>安全帽</span><strong>{{behaviorMetric('helmet').value}}</strong><small>{{behaviorMetric('helmet').detail}}</small></div></article>
          <article class="metric departures"><VisionIcon class="metric-icon" name="exit"/><div><span>离岗次数</span><strong>{{publicMode||fileFrameMode&&!result?'—':activeZone?.absenceCount??0}}<em>次</em></strong><small>{{publicMode?'公开试用不记录考勤':activeZone?.openAbsence?'离岗中':'累计'}}</small></div></article>
          <article class="metric departures"><VisionIcon class="metric-icon" name="clock"/><div><span>离岗时长</span><strong>{{shortDuration(activeZone?.awaySeconds)}}</strong><small>{{publicMode?'公开试用不记录考勤':activeZone?.openAbsence?`本次 ${shortDuration(activeZone.openAbsence.duration)}`:'累计'}}</small></div></article>
        </div>
        <div class="photography-line" :class="{alert:behaviorMetric('photographing').count>0}"><VisionIcon name="camera"/><span>拍摄</span><strong>{{behaviorMetric('photographing').value}}</strong><button v-if="!behaviorCapability('photographing').ready||reviewError" class="service-link" @click="settings=true" aria-label="行为服务配置说明">配置说明</button><small v-else>{{realtimeActive?behaviorMetric('photographing').detail:behaviorStamp}}</small></div>
        <button class="records-trigger" @click="publicMode?requestLogin():recordsOpen=true" aria-label="巡检记录与统计说明"><VisionIcon name="archive"/><span>巡检记录</span><small>{{publicMode||fileFrameMode&&!result?'—':activeZone?.absenceCount??0}} 次离岗 · {{recentEvents.length}} 条提醒</small><b>↗</b></button>
      </aside>
    </div>

    <div v-if="helmetHistoryOpen&&helmetHistory" class="settings-backdrop" @click.self="helmetHistoryOpen=false" @keydown.esc="helmetHistoryOpen=false"><section class="settings-panel helmet-history-panel" role="dialog" aria-modal="true" aria-label="历史安全帽原帧"><header><div><h2>历史安全帽候选</h2><p>原时刻 {{duration(helmetHistory.sourceTime)}} · 不代表当前画面或正式违规</p></div><button @click="helmetHistoryOpen=false" aria-label="关闭历史安全帽原帧">×</button></header><div class="settings-body"><strong>{{helmetHistoryMetric.value}}</strong><p>{{helmetHistoryMetric.detail}}</p><img v-if="helmetHistoryImage()" :src="helmetHistoryImage()" alt="安全帽候选对应的原始采样帧"/><p v-else>原帧已按六秒上限释放；这里只保留本次最近一条候选摘要。</p><p>仅对本原帧唯一关联的人员显示候选；未看清头部、遮挡或关联冲突均为未知。手机使用与拍摄结果不由安全帽模型判断。</p></div></section></div>
    <div v-if="examplesOpen" class="settings-backdrop" @click.self="examplesOpen=false" @keydown.esc="examplesOpen=false"><section class="settings-panel" role="dialog" aria-modal="true" aria-label="示例监控"><header><div><h2>示例监控</h2><p>使用管理员指定的授权录像，播放后按真实规则识别。</p></div><button @click="examplesOpen=false" aria-label="关闭示例监控">×</button></header><div class="settings-body example-list"><button v-for="example in exampleVideos" :key="example.id" @click="openExample(example)"><VisionIcon name="video"/><span>{{example.name}}</span><VisionIcon name="play"/></button></div></section></div>
    <div v-if="recordsOpen" class="settings-backdrop" @click.self="recordsOpen=false" @keydown.esc="recordsOpen=false"><section class="settings-panel records-panel" role="dialog" aria-modal="true" aria-label="巡检记录与统计说明"><header><div><h2>巡检记录</h2><p>{{activeZone?.name||'全画面'}} · 本次会话</p></div><button @click="recordsOpen=false" aria-label="关闭巡检记录">×</button></header><div class="settings-body">
        <details class="absence-list" :open="absenceRows.length>0"><summary><span>离岗记录</span><span>{{publicMode||fileFrameMode&&!result?'—':activeZone?.absenceCount??0}} 次</span></summary><div v-if="!absenceRows.length" class="empty-small">暂无离岗记录</div><article v-for="(a,i) in absenceRows" :key="i"><span class="absence-index">{{String(absenceRows.length-i).padStart(2,'0')}}</span><div><strong>{{duration(a.start)}} <b>→</b> {{a.end===null?'尚未返回':duration(a.end)}}</strong><small>{{a.interrupted?'观测中断，区间已结束':a.end===null?'离岗中':'已返回工位'}}</small></div><em>{{shortDuration(a.duration)}}</em></article></details>
        <details class="event-list" :open="recentEvents.length>0"><summary><span>行为提醒</span><span>{{recentEvents.length}} 条</span></summary><button v-for="event in recentEvents" :key="event.key+event.time" class="event" @click="seekEvent(event.time)"><span class="event-icon">!</span><div><strong>{{eventName(event.kind)}}</strong><small>{{event.zoneName}} · 原画面 {{duration(event.time)}}{{event.assurance==='Candidate'?' · 候选需复核':''}}</small></div><span>↗</span></button><p v-if="!recentEvents.length" class="empty-small">{{reviewBusy?'正在复核手机、安全帽与拍摄行为…':'暂无待复核提醒'}}</p></details>
        <details class="statistics-note" open><summary>统计说明与运行状态</summary><p v-if="historySummary" class="empty-small" role="status">历史摘要 · {{historySummary.hasResult?`最近分析 ${duration(historySummary.lastAnalyzedTime)} · 有效观测 ${duration(historySummary.observedSeconds)}`:'尚无已接受的分析帧'}}；不是当前画面或全片结论。重新识别将另开会话。</p><p v-if="fileFrameMode">录像从服务器原生分辨率解码后检测，手机只显示同一张缩略画面和同帧框；按实际显示时刻逐帧推进，等待时保留已标明时刻的静帧。正式历史分析单独运行，未分析时段、身份和行为仍为未知。</p><p v-else-if="serverTrackingMode">当前画面使用有界延迟同步分析，采样上限 5 帧/秒；根据节点与网络处理速度自适应减慢采样；吞吐不足时连续覆盖为未知，缓冲满时丢弃新输入。等待时保留同一原帧，失败或切源即清框。历史统计与行为复核仍分别记录原时刻，跟踪框不增加有效观测。</p><p v-else-if="remoteMedia">准确率优先会等待连续原帧分析；可在播放栏切换流畅预览，未分析时段不显示人员结论、不计入有效观测。录像每秒采样不保证覆盖短于一秒的事件。</p><p>历史在岗率只计算已有效观测的时段；未绑定员工时为区域占用率。100%不代表全过程在岗，须同时查看覆盖率和未知时长。</p><p>图像跟随只用于画面标记，不增加观测时长或离岗事实。指定工位只有人脸而没有可定位人体时保持待判断。</p><p>{{message||'选择视频来源后开始巡检。'}}</p><p v-if="source==='File'&&result">已分析原画面 {{duration(result.time)}}；当前播放 {{duration(clock)}}。识别框只在对应画面显示，分析延迟不作为当前画面的人员结论。</p><p v-if="ready">{{serverOnline?'识别服务已连接':'等待识别服务'}} · 有效 {{duration(displayResult?.observedSeconds)}} · 未知 {{duration(displayResult?.unknownSeconds)}} · 覆盖 {{percent(displayResult?.coverage)}}</p></details>
    </div><footer><button class="primary" @click="recordsOpen=false">返回监控</button></footer></section></div>

    <div v-if="settings" class="settings-backdrop" @click.self="settings=false" @keydown.esc="settings=false"><section class="settings-panel" role="dialog" aria-modal="true" aria-label="巡检设置"><header><div><h2>服务与巡检设置</h2><p>先查看服务状态；工位设置可选，默认识别全画面。</p></div><button @click="settings=false" aria-label="关闭设置">×</button></header><div class="settings-body">
      <section class="service-settings" aria-label="视觉服务连接">
        <header><h3>识别服务</h3><button @click="checkService" :disabled="serviceChecking">{{serviceChecking?'检测中…':'检测连接'}}</button></header>
        <div class="service-capabilities"><span>人员检测 <b>{{capabilities?.detectorReady?'模型已连接':serviceChecking?'检测中':'未连接'}}</b></span><span>安全帽 <b>{{behaviorCapability('helmet').value}}</b></span><span>手机使用 <b>{{behaviorCapability('phoneUse').value}}</b></span><span>拍摄行为 <b>{{behaviorCapability('photographing').value}}</b></span><span>人脸核验 <b>{{capabilities?.identityModelReady?'模型已连接':'未配置'}}</b></span></div>
        <p v-if="registrationError||serviceError||reviewError" class="service-error" role="status">{{registrationError||serviceError||reviewError}}</p>
        <p v-if="capabilities?.behaviorModelConfigured===false">{{helmetCandidateAvailable?'安全帽CPU模型已连接并自动产生候选；手机使用和拍摄行为尚未配置，结果保持未知。':supportsHelmetCandidate(capabilities)?behaviorCapability('helmet').detail+'；当前安全帽、手机使用和拍摄保持未知。':'行为模型尚未配置，因此不能判断玩手机、安全帽和拍摄。人员检测可以单独使用。'}}</p>
        <p v-if="capabilities?.behaviorModelConfigured===true">{{behaviorService.detail}}；“已配置”不代表已完成模型加载或现场准确率验收。</p>
        <template v-if="!publicMode"><label>连接方式<select v-model="connection" aria-label="视觉节点连接方式"><option value="platform">平台 HTTPS 中继</option><option value="direct">已登记节点直连</option></select></label>
        <p v-if="connection==='platform'">需要节点已配置并连接平台中继。已登记公开 HTTPS 地址时默认直连；手动选择中继后，本标签页会保留选择。</p>
        <template v-else><label>视觉服务地址<input v-model="edge" type="url" placeholder="https://vision.example.com" aria-label="视觉节点地址"/></label><p>由管理员在普通「系统设置」的「视觉服务地址」中登记同一 HTTPS 地址。公开地址与签名密钥分开维护。</p></template>
        </template><p v-if="publicMode">公开试用仅访问有界试用接口；人员、安全帽、手机均为候选。每票30帧/5分钟后自动排空续开；未排空时不会重新占用节点。</p><p>行为模型在服务器部署配置中连接；浏览器不运行大模型。模型连接成功后，识别效果仍需按实际场景验收。</p>
        <a class="service-doc" href="https://microi.net/doc/getting-started/docker-run.html#vision-third-party" target="_blank" rel="noopener noreferrer">查看 NAS 编排与配置步骤 ↗</a>
      </section>
      <template v-if="!publicMode"><div class="settings"><label>工位名称<input v-model="zoneName" maxlength="60" aria-label="区域名称"/></label><label>区域用途<select v-model="zoneKind"><option value="Workstation">工位</option><option value="Restricted">限制进入</option><option value="NoPhotography">拍摄监测区</option><option value="Helmet">安全帽监测区</option></select></label><label v-if="zoneKind==='Workstation'">绑定员工（可选）<select v-model="zonePerson"><option value="">按区域占用统计</option><option v-for="p in employees" :key="p.Id" :value="p.Id">{{p.Name}} · {{p.PersonNo}}</option></select></label><label>离岗宽限（秒）<input v-model.number="rules.graceSeconds" type="number" min="0" max="120"/></label><button @click="beginDrawing" :disabled="!ready">{{drawing?'取消画区':'在画面上框选'}}</button><button class="quiet" @click="resetToWholeFrame">恢复全画面</button><div class="zone-chips"><span v-for="zone in rules.zones" :key="zone.id">{{zone.name}}<button @click="removeZone(zone.id)" :disabled="running" :aria-label="`删除${zone.name}`">×</button></span></div></div>
      <label class="switch-row"><span><strong>手机 / 安全帽 / 拍摄行为</strong><small>{{behaviorService.ready?'自动执行已就绪能力；未配置或未看清的项目保留未知。':'需要先配置行为模型。当前不会提交无效复核请求。'}}</small></span><input v-model="enableBehavior" type="checkbox" :disabled="!behaviorService.ready"/></label>
      <label class="switch-row"><span><strong>人脸自动归档</strong><small>{{canCaptureFaces?(captureNotice||'将合格人脸存入本租户对象与样本库；后台命名后，匹配画面显示该名称。'):'管理员尚未启用本租户自动归档；仍可显示人脸位置。'}}</small></span><input v-model="captureFaces" type="checkbox" :disabled="!canCaptureFaces" aria-label="人脸自动归档"/></label>
      <details><summary>员工与访客核验（可选）</summary><label class="check"><input v-model="enableIdentity" type="checkbox"/>本次已取得授权，启用登记人员核验</label><label v-if="source==='File'" class="time-setting">录像发生时间（可选）<input v-model="recordedStart" type="datetime-local" aria-label="录像开始时间"/><small>只影响访客历史授权时段；不填写仍可正常巡检。</small></label><button @click="peoplePanel=!peoplePanel">人员与邀请</button><IdentityPanel v-if="peoplePanel" :edge="edge" :zones="rules.zones"/></details>
      <label v-if="source==='File'&&!remoteMedia&&!serverTrackingMode" class="switch-row"><span><strong>跟随分析播放</strong><small>开启后逐帧等待识别结果；默认连续播放，迟到结果只归入对应录像时刻。</small></span><input v-model="followAnalysis" type="checkbox" aria-label="跟随分析播放（逐帧等待）"/></label>
      <details><summary>历史与报告</summary><select v-model="savedSession" @change="restoreSession" aria-label="历史巡检会话"><option value="">选择历史巡检</option><option v-for="s in recentSessions" :key="s.SessionNo" :value="s.SessionNo">{{s.Title}} · {{s.UpdateTime}}</option></select><button @click="exportReport" :disabled="!result">导出报告</button><button @click="capture(true)" :disabled="!ready||busy">识别当前帧</button></details>
      <details v-if="source==='Gateway'"><summary>监控接入</summary><button @click="loadStreams">刷新监控源</button><label>自定义网关（可选）<input v-model="streamUrl" placeholder="已授权的 HTTPS HLS / WHEP" aria-label="监控流播放地址"/></label></details>
      </template><button v-if="publicMode" @click="requestLogin">登录管理录像、人员与历史</button>
    </div><footer><button class="primary" @click="settings=false">完成设置</button></footer></section></div>
  </section>
</template>

<script setup lang="ts">
import {computed,nextTick,onMounted,onUnmounted,ref,watch} from 'vue'
import {createPublicTrialApi,safeTrialExample} from '../public-trial-client.js'
import {createPublicBootstrapRecovery} from '../public-bootstrap-recovery.js'
import {createPublicMonitorController,createPublicMonitorCapture} from '../public-monitor-controller.js'
import {createRealtimeMonitor,createRealtimeCapture,createRealtimeProjection,supportsRealtimeMonitor,createPrivateRealtimeApi} from '../realtime-monitor.js'
import type {MicroiContext} from '../microi'
import {defaultEdgeBase,edgeRequest,edgeFetch,isEdgeHttpError,edgeBase,monitorAction,mediaAction,closeMonitorSession,registerEdgeBase} from '../monitor-api'
import {createRequestId,fileToBase64} from '../vision-api'
import {validateRules,withDefaultMonitoringRules} from '../monitoring-rules.js'
import IdentityPanel from './IdentityPanel.vue'
import VisionIcon from './VisionIcon.vue'
import {createMediaPlayback,createAnalysisHold,isPlaybackFrameCurrent,isCurrentMediaEvent,createMediaProgressGuard} from '../media-playback.js'
import {createHlsPlayback} from '../hls-playback.js'
import {behaviorServiceState} from '../service-state.js'
import {connectionPreferenceKey,readConnectionPreference,saveConnectionPreference,selectBootstrapEdge,createServiceProbe} from '../edge-connection.js'
import {defaultVideoSource,createCameraSource,createLiveClock,cameraErrorMessage} from '../camera-source.js'
import {projectTrustedPeople} from '../browser-observations.js'
import {createCaptureBudget,createFrameCapture} from '../capture-budget.js'
import {createVisualFollower,createVisualSampler,visualBox,FOLLOW_LIMITS} from '../visual-follow.js'
import {runBehaviorJob} from '../behavior-jobs.js'
import {createTimelineClient} from '../timeline-client.js'
import {createTimelinePlayback} from '../timeline-playback.js'
import {createFaceLocator,createFaceFrameCapture} from '../face-locations.js'
import {createPersonLocator} from '../person-locations.js'
import {createCurrentReviewer} from '../current-behavior.js'
import {createServerTracking,createTrackingCapture,supportsServerTracking,supportsTrackingBatch,trackingAlgorithm,trackingDisplayRows,clearTrackingCanvas,presentTrackingCanvas} from '../server-tracking.js'
import {projectCurrentPeople,currentZonePresence} from '../current-people.js'
import {createSessionCloser} from '../session-close.js'
import {createTimelineReviewer} from '../timeline-behavior.js'
import {supportsFileFrameDisplay,createFileFrameDisplay,presentFileFrameCanvas,clearFileFrameCanvas,fileFrameDisplayRows} from '../file-frame-display.js'
import {supportsHelmetCandidate,createHelmetReviewer,helmetMatchesTracking,helmetCandidateMetric,decorateHelmetRows} from '../helmet-candidate.js'
const props=defineProps<{context:MicroiContext;accessMode?:'authenticated'|'public-trial'}>()
const emit=defineEmits<{login:[]}>()
const publicMode=props.accessMode==='public-trial'
const publicExamples=ref<any[]>([]),publicFrame=ref<any>(null),publicStatus=ref<any>({status:'Idle'}),publicPicture=ref(false),publicAccurate=ref(false)
const overlayMotionPreference=window.matchMedia?.('(prefers-reduced-motion: reduce)')
const realtimeFrame=ref<any>(null),realtimeProjection=createRealtimeProjection({reducedMotion:()=>overlayMotionPreference?.matches===true})
let realtimeController:any=null,realtimeCapture:any=null,realtimeRenderHandle=0
const realtimeActive=computed(()=>(publicMode?!publicAccurate.value:edge.value!=='platform')&&supportsRealtimeMonitor(capabilities.value))
let publicApi:any=null,publicController:any=null,publicCapture:any=null,publicBootstrapRecovery:any=null,publicExampleId='',publicSeekDepth=0,publicResumeSeek=false,publicBootstrapGeneration=0
const publicBootstrapHint=ref('正在连接公开试用…')
function requestLogin(){if(publicMode){publicBootstrapGeneration++;publicBootstrapRecovery?.cancel();serviceChecking.value=false}emit('login')}
const publicHeading=computed(()=>publicStatus.value.status==='DrainPending'?'旧任务待排空':publicStatus.value.loading?'正在连接试用':realtimeActive.value&&running.value?'连续播放 · 实时定位':publicFrame.value?'原帧候选':running.value?'视频播放 · 异步识别':'画面就绪')
type Point={x:number;y:number};type Zone={id:string;name:string;kind:string;points:Point[];personId?:string;automatic?:boolean}
const library=ref(false),mediaLibrary=ref<any[]>([]),importedMedia=ref<any[]>([])
const libraryLoading=ref(false),libraryError=ref(''),importsLoading=ref(false),importsLoaded=ref(false),importError=ref('')
let libraryGeneration=0
const recordsOpen=ref(false),examplesOpen=ref(false),exampleVideos=ref<Array<{id:string;name:string}>>([])
const canCaptureFaces=ref(false),captureFaces=ref(true),captureNotice=ref('')
const recentSessions=ref<any[]>([]),savedSession=ref('')
const registeredStreams=ref<Array<{id:string;name:string}>>([]),registeredStream=ref('')
let preferenceStorage:Storage|undefined
try{preferenceStorage=window.sessionStorage}catch{/* 隐私模式禁用存储时仍可使用。 */}
const preferenceKey=connectionPreferenceKey(props.context.apiBase,props.context.osClient)
let connectionPreference=readConnectionPreference(preferenceStorage,preferenceKey)
const source=ref(defaultVideoSource()),edge=ref(defaultEdgeBase()),streamUrl=ref(''),settings=ref(false),drawing=ref(false),draft=ref<Point[]>([]),zoneName=ref('工位一'),zoneKind=ref('Workstation'),zonePerson=ref(''),employees=ref<any[]>([])
if(connectionPreference==='platform')edge.value='platform'
const cameraFacing=ref('environment'),cameraBusy=ref(false),cameraSource=createCameraSource(navigator.mediaDevices),mediaClock=createLiveClock(),captureBudget=createCaptureBudget(),frameCapture=createFrameCapture()
const serverFrameValid=ref(false),samplingState=ref<'Idle'|'WaitingForNode'|'Ready'|'Error'>('Idle')
// 同一设备判定同时约束新旧节点：移动端不回退到本地NCC/纹理扫描。
const mobileLowHeat=defaultVideoSource()==='Camera'||window.matchMedia?.('(pointer: coarse)')?.matches
const localVisualFollowEnabled=!mobileLowHeat
const visualFollower=createVisualFollower(),visualSampler=createVisualSampler(),followed=ref<any>(null)
const currentVisualSampler=createVisualSampler(undefined,1280)
const fastFaceFollower=createVisualFollower(),fastFaceCapture=createFaceFrameCapture(),fastFaceFollowing=ref<any>(null)
let fastFaceSession=''
const currentPersonCapture=createFaceFrameCapture(()=>document.createElement('canvas'),1280),currentPersonFrame=ref<any>(null)
let currentPersonSession=''
const currentBehavior=ref<any>(null),currentReviewState=ref<any>({status:'Idle'})
const currentReviewer=createCurrentReviewer({createRequest:timelineRequest,onState:(state:any)=>{currentReviewState.value=state},onResult:(frame:any)=>{currentBehavior.value=frame}})
let followTimer=0,lastVisualTime=-1,lastVisualAt=0,videoFrameHandle=0,lastSampleTime=-1
// 播放与模型准确率分开：默认先播放，后台继续使用同一可信模型，不降低阈值或伪造当前框。
const accuracyPlayback=ref(false),timelineWaiting=ref(false),timelineGate=createTimelinePlayback();let timelineResuming=false,timelinePauseExpected=false
const timelineProgress=ref({through:-1,acceptedCount:0,status:'Idle'})
const remoteMedia=ref<any>(null),timelineMessage=ref(''),historySummary=ref<any>(null),historySession=ref('')
const sessionCloser=createSessionCloser((old:string)=>closeMonitorSession(old),{onError:()=>{if(!disposed)message.value='旧巡检会话关闭未确认，请在巡检记录中检查。'}})
function closeCurrentSession(){if(publicMode){session='';return}const old=session;session='';if(old)void sessionCloser.request(old)}
function timelineRequest(){if(publicMode)throw Error('公开试用不访问私有节点接口');const target=edge.value;return (path:string,options:any)=>edgeRequest(target,path,{...options,headers:{'Content-Type':'application/json'}})}
const timelineReviewer=createTimelineReviewer({createRequest:timelineRequest,save:(payload:any)=>mediaAction('ReviewTimeline',payload),onState:(state:any)=>{if(!remoteMedia.value||!running.value)return;reviewBusy.value=['Queued','Running'].includes(state.status);reviewStatus.value=state.status;if(state.status==='Failed'||state.status==='Unavailable')reviewError.value=state.error||'行为模型本帧未就绪，结果未知';else if(state.status==='Queued'||state.status==='Running')reviewError.value=''},onResult:()=>applyTimelineReview(currentTime())})
function applyTimelineReview(time:number){const review=timelineReviewer.at(time);if(review){latestBehavior.value={...review,time:review.sourceTime};reviewBusy.value=false;reviewError.value=''}else latestBehavior.value=null}
const timeline=createTimelineClient({behavior:()=>enableBehavior.value&&!(currentPersonSession&&capabilities.value?.currentBehaviorJobsSupported===true),onBehavior:(meta:any)=>timelineReviewer.offer(meta),createRequest:timelineRequest,readWindow:(payload:any)=>mediaAction('ReadWindow',payload),clock:()=>currentTime(),onState:(state:any)=>{
 if(!running.value||!remoteMedia.value)return
 timelineProgress.value={...timelineProgress.value,...state}
 timelineGate.progress(state)
 timelineMessage.value=['Failed','ReadFailed'].includes(state.status)?'原时刻分析未完成：'+state.error:state.status==='End'?`连续分析已完成；末尾不足一秒仍按实际覆盖统计`:`连续分析至 ${duration(Math.max(0,state.through))} · 每秒采样，未覆盖时段不计入统计`
 if(fileFrameMode.value){applyNativeProjection(clock.value);return}
 // 等待分析时没有新的视频回调；用仍停留在原时刻的已解码像素建立锚点，再恢复播放。
 // 只允许当前已回读窗口，不能借未来统计或旧坐标填充当前画面。
 if(video.value?.paused&&video.value.readyState>=2)applyTimelineFrame(currentTime(),true)
 message.value=timelineMessage.value;void syncTimelinePlayback()
}})
const faceLocator=createFaceLocator({createRequest:timelineRequest,capture:async()=>{
 if(!running.value||video.value?.seeking||document.hidden)return null
 const frame=await fastFaceCapture.read(video.value,()=>currentTime(),captureFastFaceSnapshot)
 return frame?{time:frame.time,image:await fileToBase64(frame.blob as Blob)}:null
},onResult:(frame:any)=>{
 if(!localVisualFollowEnabled||serverTrackingMode.value||fileFrameMode.value){fastFaceFollowing.value=null;return}
 if(!frame){fastFaceFollower.reset();fastFaceFollowing.value=null;return}
 // 只是定位锚点。脸框单独绘制，绝不写result/人数/身份/工位和行为记录。
 fastFaceFollower.anchor({time:frame.time,sequence:frame.sequence,people:frame.faces.map((face:any,index:number)=>({id:'face-'+index,box:face.box,faceBox:face.box,faceScore:face.score,evidenceKind:'face'}))},frame.valid)
 fastFaceFollowing.value=fastFaceFollower.read(currentTime())
}})
const personLocator=createPersonLocator({createRequest:timelineRequest,behavior:()=>enableBehavior.value&&capabilities.value?.currentBehaviorJobsSupported===true,capture:async()=>{
 if(!running.value||video.value?.seeking||document.hidden)return null
 if(serverTrackingMode.value&&(!enableBehavior.value||capabilities.value?.currentBehaviorJobsSupported!==true||performance.now()-lastPersonBehaviorAt<30000))return null
 const frame=await currentPersonCapture.read(video.value,()=>currentTime(),(surface:HTMLCanvasElement,time:number)=>{if(localVisualFollowEnabled&&!serverTrackingMode.value){const gray=currentVisualSampler.readCaptured(surface,time);if(gray)visualFollower.push(gray)}})
 if(frame&&serverTrackingMode.value)lastPersonBehaviorAt=performance.now()
 return frame?{time:frame.time,image:await fileToBase64(frame.blob as Blob)}:null
},onResult:(frame:any)=>{
 currentPersonFrame.value=frame
 if(!frame){if(!serverTrackingMode.value)clearBodyVisual();return}
 if(localVisualFollowEnabled&&!serverTrackingMode.value){visualFollower.anchor(frame,frame.valid);followed.value=visualFollower.read(currentTime())}
 if(frame.valid&&enableBehavior.value&&capabilities.value?.currentBehaviorJobsSupported===true)currentReviewer.offer(frame.meta)
}})
const trackingCanvas=ref<HTMLCanvasElement|null>(null),trackingFrame=ref<any>(null),trackingState=ref<any>({status:'Idle'})
const helmetHistory=ref<any>(null),helmetHistoryOpen=ref(false),helmetCandidateState=ref<any>({status:'Idle'})
// PPE复用跟踪已经编码的原帧；旁路不等待、不重新采集，也不把历史候选套到新画面。
const helmetReviewer=createHelmetReviewer({createRequest:timelineRequest,capabilities:()=>capabilities.value,enabled:()=>enableBehavior.value&&running.value&&!document.hidden&&edge.value!=='platform'&&serverTrackingMode.value&&helmetDisplayReady.value,onResult:(value:any)=>{helmetHistory.value=value;if(!value)helmetHistoryOpen.value=false},onState:(state:any)=>{helmetCandidateState.value=state}})
const nativeFileFrame=ref<any>(null),nativeFileState=ref<any>({status:'Idle'})
let nativeFileSession=''
function clearNativePicture(){nativeFileFrame.value=null;clearFileFrameCanvas(trackingCanvas.value);if(fileFrameMode.value){result.value=null;serverFrameValid.value=false}}
// 文件显示作业与正式 Timeline 独立：前者只呈现同帧坐标，后者仍按原规则授权分析和落库。
const nativeFile=createFileFrameDisplay({createRequest:timelineRequest,present:(decoded:any,packet:any)=>{
 if(disposed||!running.value||!fileFrameMode.value)throw Error('录像原帧已撤销')
 nativeFileFrame.value=null;presentFileFrameCanvas(trackingCanvas.value,decoded,packet)
 nativeFileFrame.value=packet;clock.value=packet.actualTime;cancelScrub();fit();applyNativeProjection(packet.actualTime)
},clear:clearNativePicture,onState:(state:any)=>{
 nativeFileState.value=state
 if(fileFrameMode.value&&state.status==='End')playing.value=false
 if(fileFrameMode.value&&state.status==='Unavailable'){playing.value=false;cancelScrub()}
}})
function stopNativeFile(){nativeFileSession='';nativeFile.stop()}
function startNativeFile(){
 if(!session||!running.value||!fileFrameMode.value||!remoteMedia.value)return
 playback.pause();playing.value=true
 if(nativeFileSession===session){nativeFile.play();return}
 nativeFileSession=session
 const described=remoteMedia.value
 nativeFile.open({assetId:described.assetId,objectId:described.objectId,sourceSha256:described.sourceSha256,session,tenant:props.context.osClient.toLowerCase(),duration:described.duration},{time:Math.min(clock.value,Math.max(0,described.duration-.4)),playing:true})
}
function applyNativeProjection(time:number){
 if(!fileFrameMode.value)return
 const point=timeline.at(time)
 // 只读取当前已呈现原 PTS 的 sealed 投影；没有相应分析时刻即未知，不挪用未来/别时刻结论。
 if(point&&Math.abs(point.point.time-time)<=.150001){result.value=point.point.result;serverFrameValid.value=point.point.valid}
 else{result.value=null;serverFrameValid.value=false}
 applyTimelineReview(time)
}
// 桌面保留原生细节供服务端跟随；手机与粗指针设备仍使用低负载采样。
const trackingCapture=createTrackingCapture({encode:fileToBase64,longEdge:mobileLowHeat?640:1280})
let trackingSession='',trackingGeneration=0,lastPersonBehaviorAt=-Infinity
function clearTrackingPicture(){trackingFrame.value=null;if(!fileFrameMode.value)clearTrackingCanvas(trackingCanvas.value)}
// 复用设备判定；粗指针设备也限JPEG采集为最多2Hz，桌面继续按实际往返反馈调度。
const minimumCaptureIntervalMs=mobileLowHeat?500:200
const serverTracker=createServerTracking({minimumCaptureIntervalMs,createRequest:timelineRequest,offerCandidate:(lease:any)=>helmetReviewer.offer(lease),capture:async()=>{
 if(disposed||!running.value||document.hidden||!serverTrackingMode.value)return null
 return trackingCapture.read(video.value,()=>currentTime())
},present:(frame:any,packet:any)=>{
 const canvas=trackingCanvas.value;if(!canvas||!running.value||!serverTrackingMode.value)return
 trackingFrame.value=null;presentTrackingCanvas(canvas,frame,packet)
 trackingFrame.value=packet;fit()
},clear:clearTrackingPicture,onState:(state:any)=>{trackingState.value=state}})
function stopServerTracking(){trackingSession='';helmetReviewer.cancel();serverTracker.stop();trackingCapture.close()}
function startServerTracking(){
 if(!session||!running.value||!serverTrackingMode.value||trackingSession)return
 trackingSession=createRequestId('tracking')
 try{serverTracker.start({session:trackingSession,source:createRequestId('source'),generation:++trackingGeneration,model:capabilities.value.personLocationsModel,modelSha256:capabilities.value.personLocationsModelSha256,algorithm:trackingAlgorithm(capabilities.value),batch:supportsTrackingBatch(capabilities.value)})}
 catch{trackingSession='';clearTrackingPicture();trackingState.value={status:'Unavailable'}}
}
// 快脸请求与灰度锚点都取同一张canvas；canvas没有video.readyState，不能走视频采样入口。
function captureFastFaceSnapshot(surface:HTMLCanvasElement,time:number){if(!localVisualFollowEnabled||serverTrackingMode.value||fileFrameMode.value)return;const gray=visualSampler.readCaptured(surface,time);if(gray)fastFaceFollower.push(gray)}
// 录像也能定位实际解码画面的人脸；独立通道只管框，不等待慢人体模型、不写入录像考勤。
function stopFastFaces(){stopServerTracking();lastPersonBehaviorAt=-Infinity;fastFaceSession='';faceLocator.stop();fastFaceCapture.close();currentPersonSession='';personLocator.stop();currentReviewer.cancel();currentReviewState.value={status:'Idle'};currentPersonCapture.close();currentVisualSampler.close()}
function startFastFaces(){
 if(publicMode||realtimeActive.value||fileFrameMode.value)return
 if(serverTrackingMode.value)startServerTracking()
 if(!serverTrackingMode.value&&session&&fastFaceSession!==session&&running.value&&edge.value!=='platform'&&capabilities.value?.faceLocationsReady===true&&capabilities.value?.faceLocationsTransport==='direct'){fastFaceSession=session;faceLocator.start(session)}
 if((!serverTrackingMode.value||enableBehavior.value&&capabilities.value?.currentBehaviorJobsSupported===true)&&session&&currentPersonSession!==session&&running.value&&edge.value!=='platform'&&capabilities.value?.personLocationsReady===true&&capabilities.value?.personLocationsTransport==='direct'){
  personLocator.start(session,capabilities.value.personLocationsModel,capabilities.value.personLocationsModelSha256);currentPersonSession=session
 }
}
function sampleVisual(time=currentTime(),pausedRecording=false){
  if(!localVisualFollowEnabled)return
  if(fileFrameMode.value)return
  if(serverTrackingMode.value)return
  if(!running.value||!ready.value||document.hidden||(video.value?.paused&&!(pausedRecording&&source.value==='File'&&remoteMedia.value)))return
  try{const face=visualSampler.read(video.value,time),frame=currentPersonSession?currentVisualSampler.read(video.value,time):face;if(frame){visualFollower.push(frame);if(face)fastFaceFollower.push(face);if(time!==lastVisualTime){lastVisualTime=time;lastVisualAt=performance.now()}}}catch{visualFollower.reset()}
}
function tickVisual(){
  if(publicMode||realtimeActive.value)return
  clearTimeout(followTimer)
  if(disposed||!running.value||document.hidden)return
  if(fileFrameMode.value)return
  if(serverTrackingMode.value){if(remoteMedia.value)startTimelineFrames();return}
  if(!localVisualFollowEnabled){clock.value=currentTime();if(source.value==='File'&&remoteMedia.value)startTimelineFrames();return}
  if(source.value==='File'&&remoteMedia.value){startTimelineFrames();return}
  const time=currentTime();sampleVisual(time);clock.value=time
  followed.value=performance.now()-lastVisualAt<450&&(currentPersonSession||serverOnline.value&&serverFrameValid.value)?visualFollower.read(time):null
  fastFaceFollowing.value=performance.now()-lastVisualAt<450?fastFaceFollower.read(time):null
  followTimer=window.setTimeout(tickVisual,FOLLOW_LIMITS.intervalMs)
}
function clearBodyVisual(){visualFollower.reset();followed.value=null}
function clearVisual(){clearTimeout(followTimer);if(videoFrameHandle&&video.value?.cancelVideoFrameCallback)video.value.cancelVideoFrameCallback(videoFrameHandle);videoFrameHandle=0;lastSampleTime=-1;currentPersonFrame.value=null;clearBodyVisual();fastFaceFollower.reset();fastFaceFollowing.value=null;lastVisualTime=-1;lastVisualAt=0}
function applyTimelineFrame(time:number,pausedRecording=false){
  if(fileFrameMode.value){applyNativeProjection(clock.value);return}
  clock.value=time;applyTimelineReview(time)
  // 先给当前真实解码帧取纹理；即使人体首帧还没返回，快脸也必须有当前像素可跟随。
  if(localVisualFollowEnabled&&!serverTrackingMode.value){
   if(time-lastSampleTime>=FOLLOW_LIMITS.intervalMs/1000){sampleVisual(time,pausedRecording);lastSampleTime=time}
   fastFaceFollowing.value=performance.now()-lastVisualAt<450?fastFaceFollower.read(time):null
   if(currentPersonSession)followed.value=performance.now()-lastVisualAt<450?visualFollower.read(time):null
  }
  const point=timeline.at(time)
  if(!point||time>timeline.progress().through+.001||time-point.point.time>1.3){result.value=null;serverFrameValid.value=false;if(!currentPersonSession)followed.value=null;return}
  // 锚点采样不依赖常规8Hz是否到点；暂停只允许同一已解码录像帧，不推动考勤时间。
  if(localVisualFollowEnabled&&(time-lastSampleTime>=FOLLOW_LIMITS.intervalMs/1000||point.anchorEligible)){sampleVisual(time,pausedRecording);lastSampleTime=time}
  if(point.displayFresh){captureNotice.value=point.point.result.captureStatus==='Completed'?(point.point.result.samplesAdded?'已归档合格人脸；可到对象库命名。':'已匹配本租户私有图库。'):point.point.result.captureStatus==='Unavailable'?'本帧人脸归档不可用，人员定位继续。':point.point.result.captureStatus==='NoEligibleFace'?'本帧没有达到归档质量要求的人脸。':'';result.value=point.point.result;serverFrameValid.value=point.point.valid;serverOnline.value=true}
  if(localVisualFollowEnabled&&!serverTrackingMode.value&&!currentPersonSession&&point.anchorEligible&&(point.fresh||!visualFollower.read(time)))visualFollower.anchor(point.point.result,point.point.valid)
  if(localVisualFollowEnabled&&!serverTrackingMode.value&&!currentPersonSession)followed.value=serverFrameValid.value?visualFollower.read(time):null
}
function startTimelineFrames(){
 if(fileFrameMode.value)return
 const v=video.value;if(!v||videoFrameHandle||!running.value||!remoteMedia.value)return
 if(!v.requestVideoFrameCallback){message.value='此浏览器不支持精确帧回调，录像仍可播放；原时刻结果在记录中查看。';return}
 videoFrameHandle=v.requestVideoFrameCallback((_now:number,metadata:VideoFrameCallbackMetadata)=>{
  videoFrameHandle=0;if(!running.value||!remoteMedia.value||disposed||document.hidden)return
  applyTimelineFrame(metadata.mediaTime)
  void syncTimelinePlayback()
  startTimelineFrames()
 })
}
const capabilities=ref<any>(null),serviceChecking=ref(false),serviceError=ref(''),registeredEdge=ref(''),registrationError=ref(''),analysisHolding=ref(false),followAnalysis=ref(false)
const fileFrameMode=computed(()=>!publicMode&&!realtimeActive.value&&source.value==='File'&&!!remoteMedia.value&&!historySummary.value&&supportsFileFrameDisplay(capabilities.value,edge.value))
const fileFramePicture=computed(()=>fileFrameMode.value&&ready.value)
const nativeFileRows=computed(()=>fileFrameDisplayRows(enableBehavior.value?nativeFileFrame.value:nativeFileFrame.value?{...nativeFileFrame.value,helmetCandidate:null}:null))
const nativeDisplayTitle=computed(()=>!running.value?'原帧已暂停':nativeFileState.value.status==='Unavailable'?'原帧待恢复':['WaitingForNode','Draining'].includes(nativeFileState.value.status)?'等待节点':'原帧分析中')
const serverTrackingMode=computed(()=>!publicMode&&!realtimeActive.value&&!fileFrameMode.value&&supportsServerTracking(capabilities.value,edge.value))
const trackingDisplay=computed(()=>serverTrackingMode.value&&ready.value&&running.value&&playing.value)
const trackingRows=computed(()=>trackingDisplayRows(trackingFrame.value))
const helmetDisplayReady=computed(()=>source.value==='File'?supportsFileFrameDisplay(capabilities.value,edge.value):serverTrackingMode.value)
const helmetCandidateAvailable=computed(()=>edge.value!=='platform'&&helmetDisplayReady.value&&supportsHelmetCandidate(capabilities.value))
const currentHelmetCandidate=computed(()=>{
 if(!enableBehavior.value)return null
 if(fileFrameMode.value)return nativeFileFrame.value?.helmetCandidate||null
 const history=helmetHistory.value,frame=trackingFrame.value,canvas=trackingCanvas.value
 if(!running.value||!trackingDisplay.value||!history?.viewable||!helmetMatchesTracking(history.packet,frame)||!canvas)return null
 if(canvas.dataset.presentedPts!==String(frame.time)||canvas.dataset.presentedSequence!==String(frame.sequence)||canvas.dataset.presentedFramehash!==frame.imageSha256)return null
 return history.packet.helmetCandidate
})
const unassociatedHelmetHeads=computed(()=>{
 const candidate=currentHelmetCandidate.value
 return (candidate?.headCandidates||[]).filter((head:any)=>!(candidate.people||[]).some((person:any)=>person.state!=='Unknown'&&person.headBox&&['x','y','w','h'].every(key=>Math.abs(person.headBox[key]-head.box[key])<=1e-7)))
})
const helmetHistoryMetric=computed(()=>helmetCandidateMetric(helmetHistory.value?.packet?.helmetCandidate))
// 按需读仍有效的lease，不用computed缓存data URL，避免关闭弹层后旧字符串跨六秒留存。
function helmetHistoryImage(){const history=helmetHistory.value,image=history?.viewable?history.getImage():null;return image?'data:image/jpeg;base64,'+image:''}
const behaviorService=computed(()=>publicMode?publicServiceState(''):behaviorServiceState(capabilities.value,serviceError.value,'',edge.value,helmetDisplayReady.value))
function behaviorCapability(kind:string){return publicMode?publicServiceState(kind):behaviorServiceState(capabilities.value,serviceError.value,kind,edge.value,helmetDisplayReady.value)}
const behaviorEnabled=computed(()=>enableBehavior.value&&behaviorService.value.ready)
const legacyBehaviorEnabled=computed(()=>behaviorEnabled.value&&capabilities.value?.behaviorModelConfigured===true&&!(serverTrackingMode.value&&capabilities.value?.currentBehaviorJobsSupported===true))
let cameraOpeningOp=-1
function currentTime(){return fileFrameMode.value?clock.value:mediaClock.read(video.value?.currentTime||0,source.value!=='File')}
const rules=ref<{graceSeconds:number;confirmSeconds:number;maxGapSeconds:number;recordedAt?:string;monitorHelmet?:boolean;monitorPhotography?:boolean;zones:Zone[]}>(withDefaultMonitoringRules({}) as any)
const video=ref<HTMLVideoElement|null>(null),videoElementEpoch=ref(0),stage=ref<HTMLElement|null>(null),fileInput=ref<HTMLInputElement|null>(null),overlayStyle=ref<Record<string,string>>({})
const mediaRecovering=ref(false)
let publicLoadAbort:AbortController|null=null,mediaResumeWanted=false
const ready=ref(false),camera=ref(false),running=ref(false),busy=ref(false),uploading=ref(false),error=ref(''),message=ref(''),enableBehavior=ref(true),enableIdentity=ref(false),peoplePanel=ref(false),result=ref<any>(null),clock=ref(0)
const scrubDraft=ref<number|null>(null),seekPosition=computed(()=>scrubDraft.value??clock.value);let scrubChanged=false
let media:MediaStream|null=null,operation=0,timer=0,revision=0,sequence=0,session='',asset='',lastCaptured=-1,discontinuity=true,sourceObject='',controller:AbortController|null=null,resize:ResizeObserver|null=null,peer:RTCPeerConnection|null=null,disposed=false,ticketTimer=0
let uploadController:AbortController|null=null;
let pendingMediaStart:{op:number;prepared:boolean}|null=null
let saveQueue:Promise<any>=Promise.resolve();const reviewBusy=ref(false),reviewError=ref('');let lastReviewAt=0,reviewController:AbortController|null=null
const reviewStatus=ref('')
const reviewAnnotations=computed(()=>fileFrameMode.value||serverTrackingMode.value?[]:result.value?.events?.filter((e:any)=>e.box&&(source.value==='File'?isPlaybackFrameCurrent(e.time,clock.value):Math.abs(clock.value-e.time)<1.5))||[])
const recordedStart=computed({get:()=>{const v=rules.value.recordedAt;if(!v)return '';const d=new Date(v);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16)},set:(v:string)=>{const d=new Date(v);rules.value.recordedAt=v&&Number.isFinite(d.getTime())?d.toISOString():undefined}})
const expanded=ref(false),playing=ref(false),mediaDuration=ref(0),playbackBlocked=ref(false)
const connection=computed({get:()=>edge.value==='platform'?'platform':'direct',set:(v:string)=>{connectionPreference=v;saveConnectionPreference(preferenceStorage,preferenceKey,v);edge.value=v==='platform'?'platform':registeredEdge.value||(defaultEdgeBase()==='platform'?'':defaultEdgeBase());void checkService()}})
const playback=createMediaPlayback(()=>video.value,()=>{playbackBlocked.value=true;message.value='视频已就绪，点击“播放”即可继续。'},(text:string)=>{error.value=text})
const mediaProgressGuard=createMediaProgressGuard({getVideo:()=>video.value,onStall:(state:any)=>{void recoverPublicPlayback(state)}})
// 同一video元素连续换大录像会复用原生解码器；换源明确淘汰旧DOM并隔离其排队事件。
async function replaceVideoElement(op:number){
 mediaProgressGuard.cancel();playback.invalidate();videoElementEpoch.value++
 await nextTick();return op===operation&&!disposed?video.value:null
}
const hlsPlayback=createHlsPlayback(()=>video.value,async()=>(await import('hls.js')).default,(text='')=>{error.value=text;pause()})
const analysisHold=createAnalysisHold(()=>video.value,(held=false)=>{analysisHolding.value=held})
async function playSafely(op=operation,valid=()=>true){playbackBlocked.value=false;return playback.play(()=>op===operation&&!disposed&&valid())}
// 公开数据与正式巡检会话、媒体接口隔离；原stage/工具栏/指标读取此适配器。
// 登录模式保留既有分发链，匿名模式不回落私有接口。
function clearPublicPicture(){publicFrame.value=null;publicPicture.value=false;realtimeFrame.value=null;realtimeProjection.clear();clearTrackingCanvas(trackingCanvas.value);if(trackingCanvas.value){delete trackingCanvas.value.dataset.presentedTime;delete trackingCanvas.value.dataset.imageSha256;}serverFrameValid.value=false}
function startRealtimeRender(){
 const v=video.value;if(!v||realtimeRenderHandle||!running.value||!realtimeActive.value||disposed)return
 const update=()=>{realtimeRenderHandle=0;if(disposed||!running.value||!realtimeActive.value)return;clock.value=currentTime();realtimeFrame.value=realtimeProjection.read(clock.value);startRealtimeRender()}
 realtimeRenderHandle=requestAnimationFrame(update)
}
function publicServiceState(kind:string){
 const caps=capabilities.value,helmet=caps?.helmetCandidateReady===true,phone=caps?.behaviorModelConfigured===true
 const ready=kind==='helmet'?helmet:kind?phone:helmet||phone
 return {ready,value:ready?kind==='helmet'?'CPU候选已连接':kind?'候选已配置':'候选已连接':'未配置',detail:kind==='helmet'?'专用CPU安全帽候选，未知不等于正常':'手机须独立证据；模型配置不代表已加载或准确率通过'}
}
const publicPeople=computed<any[]>(()=>realtimeActive.value?realtimeFrame.value?.people||[]:publicFrame.value?.result?.valid===true?publicFrame.value.result.people.map((p:any)=>({...p,displayBox:{...p.box},locationOnly:true,...(p.trackId?{trackingOnly:true}:{nativeDisplayOnly:true})})):[])
const publicFaces=computed<any[]>(()=>realtimeActive.value?realtimeFrame.value?.faces||[]:publicFrame.value?.result?.valid===true?(publicFrame.value.result.faces||[]).map((face:any)=>({id:face.trackId,displayBox:{...face.box},locationOnly:true})):[])
function publicBehaviorMetric(kind:string){
 const packet=publicFrame.value,people=packet?.result?.people||[],stamp=packet?`原帧 ${duration(packet.sourceTime)} · 候选`:'等待有效原帧'
 if(!packet||packet.result.valid!==true)return {value:'待判断',detail:stamp,count:0}
 if(kind==='helmet'){
  const known=people.filter((p:any)=>['Helmet','NoHelmet'].includes(p.helmetCandidate?.state)),bad=known.filter((p:any)=>p.helmetCandidate.state==='NoHelmet').length
  const insufficient=!known.length&&people.some((p:any)=>['PersonTooSmall','NoHeadEvidence'].includes(p.helmetCandidate?.reason))
  const times=(known.length?known:people).map((p:any)=>p.helmetCandidate?.sourceTime).filter((t:any)=>typeof t==='number'&&Number.isFinite(t)&&t>=0&&t<=packet.sourceTime)
  const originalTime=times.length?Math.min(...times):packet.result.helmetReview?.sourceTime
  const helmetStamp=typeof originalTime==='number'&&Number.isFinite(originalTime)&&originalTime>=0&&originalTime<=packet.sourceTime?`原帧 ${duration(originalTime)} · 候选`:stamp
  return {value:known.length?bad?`${bad}人疑似未戴`:'疑似已戴':'待判断',detail:helmetStamp+(insufficient?' · 头部细节不足':known.length<people.length?' · 部分未知':''),count:bad}
 }
 const known=people.filter((p:any)=>typeof p[kind]==='boolean'),bad=known.filter((p:any)=>p[kind]===true).length
 if(!known.length&&realtimeActive.value){
  const review=packet?.result?.phoneReview
  if(review?.status==='Running')return {value:'复核中',detail:`手机目标原帧 ${duration(review.sourceTime)} · 视频继续播放`,count:0}
  if(review?.status==='Reviewed'&&typeof review[kind]==='boolean')return {value:review[kind]?'历史疑似':'历史未发现',detail:`原帧 ${duration(review.sourceTime)} · 不代表当前画面`,count:0}
  if(review?.status==='Unknown'){
   const reason=String(review.reason||''),detail=reason.startsWith('ProviderRecovery')?'行为服务准备中':reason==='ProviderBusy'?'行为服务忙':reason==='ProviderModelConflict'||reason==='ProfileRejected'?'行为服务配置待检查':'未取得可靠行为结论'
   return {value:'待判断',detail:`原帧 ${duration(review.sourceTime)} · ${detail}，结果未知`,count:0}
  }
  const phones=people.filter((p:any)=>p.phoneCandidate?.state==='PhoneVisible').length
  return {value:phones?'手机目标待复核':'待判断',detail:phones?'已发现手机目标；使用或拍摄行为待复核':'未取得清晰手机证据，行为未知',count:0}
 }
 return {value:known.length?bad?`${bad}人疑似`:'本原帧未发现':'待判断',detail:stamp+(known.length<people.length?' · 部分未知':''),count:bad}
}
async function bootstrapPublic(){
 if(!publicMode||disposed||!publicBootstrapRecovery)return
 const generation=++publicBootstrapGeneration,priorServiceError=serviceError.value
 serviceChecking.value=true;serviceError.value=''
 // 只清除本轮连接提示，不能用重连覆盖正在播放的新消息、媒体错误或重新开始会话。
 if(error.value===priorServiceError)error.value=''
 try{const data=await publicBootstrapRecovery.run();if(disposed||generation!==publicBootstrapGeneration)return;publicExamples.value=(data.examples||[]).map(safeTrialExample).filter(Boolean);exampleVideos.value=publicExamples.value.map(({id,name}:any)=>({id,name}));capabilities.value={...data.capabilities,detectorReady:data.capabilities?.personLocationsReady===true};serverOnline.value=capabilities.value.detectorReady;if(!ready.value&&!running.value)message.value='选择示例或显式打开摄像头；公开试用不记录正式考勤。'}
 catch(e){if(!disposed&&generation===publicBootstrapGeneration&&(e as Error)?.name!=='AbortError'){const retryAfter=Math.max(Number((e as any)?.retryAfterSeconds)||0,publicBootstrapRecovery.getState().retryAfterSeconds||0);serviceError.value=(e instanceof Error?e.message:'公开试用暂不可用')+(retryAfter>0?`，可在约${retryAfter}秒后重试连接。`:'');if(!ready.value&&!running.value)error.value=serviceError.value}}
 finally{if(generation===publicBootstrapGeneration)serviceChecking.value=false}
}
async function waitPublicMedia(op:number){
 const v=video.value;if(!v)return false;if(v.readyState>=2)return op===operation&&!disposed
 const signal=publicLoadAbort?.signal;if(signal?.aborted)return false
 await new Promise<void>((resolve,reject)=>{const done=()=>{cleanup();resolve()},failed=()=>{cleanup();reject(Error('公开示例未能解码，可点击“恢复画面”重试'))},cancel=()=>{cleanup();reject(new DOMException('已取消','AbortError'))},timeout=setTimeout(()=>{cleanup();reject(Error('公开示例读取超时，可点击“恢复画面”重试'))},10000);function cleanup(){clearTimeout(timeout);v!.removeEventListener('loadeddata',done);v!.removeEventListener('error',failed);signal?.removeEventListener('abort',cancel)}v.addEventListener('loadeddata',done,{once:true});v.addEventListener('error',failed,{once:true});signal?.addEventListener('abort',cancel,{once:true});if(signal?.aborted)cancel()})
 return op===operation&&!disposed
}
async function seekPublic(time:number,signal:AbortSignal){
 const v=video.value;if(!v||signal.aborted)throw new DOMException('已取消','AbortError')
 if(Math.abs(v.currentTime-time)<.00001&&v.readyState>=2)return
 publicSeekDepth++
 try{await new Promise<void>((resolve,reject)=>{const done=()=>{cleanup();resolve()},cancel=()=>{cleanup();reject(new DOMException('已取消','AbortError'))},timeout=setTimeout(()=>{cleanup();reject(Error('原帧跳转超时'))},10000);function cleanup(){clearTimeout(timeout);v!.removeEventListener('seeked',done);signal.removeEventListener('abort',cancel)}v.addEventListener('seeked',done,{once:true});signal.addEventListener('abort',cancel,{once:true});v.currentTime=time;if(signal.aborted)cancel()})}
 finally{publicSeekDepth--}
 clock.value=v.currentTime
}
async function openPublicExample(id:string){
 const example=publicExamples.value.find((row:any)=>row.id===id);if(!example)return
 examplesOpen.value=false;source.value='File';await nextTick();stopMedia();const op=operation;publicExampleId=id;error.value='';mediaRecovering.value=false;mediaResumeWanted=true
 const v=await replaceVideoElement(op);if(!v)return;publicLoadAbort=new AbortController();v.crossOrigin='anonymous';v.src=example.url;v.load()
 try{if(!await playSafely(op)||!await waitPublicMedia(op))return;if(publicAccurate.value)v.pause();ready.value=true;mediaDuration.value=Number.isFinite(v.duration)?v.duration:example.duration;fit();await startPublic()}
 catch(e){if(op===operation&&(e as Error).name!=='AbortError')fail(e)}
}
function armPublicMediaRecovery(){
 if(!publicMode||source.value!=='File'||publicAccurate.value||mediaRecovering.value||document.hidden||!publicExampleId)return
 const op=operation,generation=runGeneration
 mediaProgressGuard.watch({wanted:mediaResumeWanted||!video.value?.paused,isCurrent:()=>!disposed&&!document.hidden&&op===operation&&generation===runGeneration})
}
async function recoverPublicPlayback(state?:{video:HTMLVideoElement;source:string;time:number;wanted:boolean}){
 if(!publicMode||source.value!=='File'||mediaRecovering.value||disposed)return
 const old=video.value,example=publicExamples.value.find((row:any)=>row.id===publicExampleId)
 if(!old||!example||state&&(state.video!==old||state.source!==(old.currentSrc||old.src)))return
 const wanted=state?.wanted??mediaResumeWanted,time=Math.max(0,Number.isFinite(state?.time)?state!.time:Number.isFinite(old.currentTime)?old.currentTime:0)
 mediaRecovering.value=true;stopMedia();const op=operation,generation=runGeneration;mediaResumeWanted=wanted
 message.value='正在恢复录像画面，保留刚才进度和播放状态。';error.value=''
 const current=()=>op===operation&&generation===runGeneration&&!disposed
 try{
  const v=await replaceVideoElement(op);if(!v||!current())return
  publicLoadAbort=new AbortController();v.crossOrigin='anonymous';v.src=example.url;v.load()
  if(!await waitPublicMedia(op)||!current())return
  mediaDuration.value=Number.isFinite(v.duration)?v.duration:example.duration
  const target=Math.min(time,Math.max(0,mediaDuration.value-.1))
  if(target>0)await seekPublic(target,publicLoadAbort.signal)
  if(!current())return;ready.value=true;clock.value=v.currentTime;fit()
  if(wanted){if(!await playSafely(op,current)||!current())return;await startPublic()}
  else{v.pause();playing.value=false}
  if(op===operation)message.value='录像画面已重新载入；人员与行为等待新原帧。'
 }catch(e){if(current()&&(e as Error).name!=='AbortError')error.value=(e as Error).message||'录像仍未能解码，请切换示例或重试。'}
 finally{if(op===operation)mediaRecovering.value=false}
}
async function startPrivateRealtime(){
 if(disposed||!ready.value||running.value||publicStatus.value.loading)return
 const op=operation,generation=++runGeneration;error.value='';settings.value=false
 try{
  clearPublicPicture();if(!await playSafely(op,()=>generation===runGeneration))return
  if(op!==operation||generation!==runGeneration||disposed)return
  await realtimeController.start({SourceKind:source.value});serverOnline.value=true;startRealtimeRender()
 }catch(e){if(op===operation&&generation===runGeneration)error.value=e instanceof Error?e.message:'实时识别暂不可用，视频继续播放。'}
}
async function startPublic(){
 if(disposed||!ready.value||running.value||publicStatus.value.loading)return
 const op=operation,generation=++runGeneration;publicStatus.value={...publicStatus.value,loading:true};error.value='';settings.value=false
 try{
  const v=video.value;if(!v)return
  if(source.value==='Camera'||!publicAccurate.value){if(!await playSafely(op,()=>generation===runGeneration))return}else v.pause()
  if(!await waitPublicMedia(op)||generation!==runGeneration)return
  if(!capabilities.value?.personLocationsReady)throw Error(serviceError.value||'人员模型尚未就绪')
  if(realtimeActive.value){await publicController.stop();if(op!==operation||generation!==runGeneration)return;await realtimeController.start(source.value==='Camera'?{SourceKind:'Camera'}:{SourceKind:'Example',ExampleId:publicExampleId});startRealtimeRender()}
  else{await realtimeController?.stop();if(op!==operation||generation!==runGeneration)return;await publicController.start(source.value==='Camera'?{SourceKind:'Camera'}:{SourceKind:'Example',ExampleId:publicExampleId})}
  if(op===operation&&generation===runGeneration)armPublicMediaRecovery()
 }catch(e){if(op===operation&&generation===runGeneration)error.value=e instanceof Error?e.message:'公开试用未完成'}
 finally{if(op===operation&&generation===runGeneration)publicStatus.value={...publicStatus.value,loading:false}}
}
async function togglePublicAccuracy(){
 const resume=running.value;pause();publicAccurate.value=!publicAccurate.value;clearPublicPicture();if(resume)await startPublic()
}
publicApi=publicMode?createPublicTrialApi({apiBase:props.context.apiBase,tenant:props.context.osClient}):null
publicBootstrapRecovery=publicMode?createPublicBootstrapRecovery({request:(signal:AbortSignal)=>publicApi('Bootstrap',{},signal),onState:(state:any)=>{if(disposed)return;publicBootstrapHint.value=state.status==='Retrying'?`连接暂未恢复，正在等待第${state.attempt+1}次重试（最多3次）。`:`正在连接公开试用${state.attempt>1?`（第${state.attempt}次/3）`:''}…`}}):null
const realtimeApi=publicMode?publicApi:createPrivateRealtimeApi({request:(path:string,options:any)=>edgeRequest(edge.value,path,options),endpoint:()=>edgeBase(edge.value),identity:()=>enableIdentity.value})
 const realtimeImageEdge=()=>mobileLowHeat?640:capabilities.value?.realtimeFramesMaxLongEdge===1920?1920:1280
 realtimeCapture=createRealtimeCapture({longEdge:realtimeImageEdge})
 realtimeController=createRealtimeMonitor({api:realtimeApi,sourceKinds:publicMode?['Camera','Example']:['Camera','File','Gateway'],allowIdentity:!publicMode,fetcher:publicMode?globalThis.fetch:(url:string,options:any)=>{const base=edgeBase(edge.value);if(!url.startsWith(base+'/realtime/'))throw Error('RealtimeEndpointRejected');return edgeFetch(edge.value,url.slice(base.length),options)},minimumIntervalMs:mobileLowHeat?500:200,maxLongEdge:()=>realtimeImageEdge()===1920?1920:1280,capture:(signal:AbortSignal,maxLongEdge:number,captureScope:any)=>document.hidden?null:realtimeCapture.read(video.value,currentTime,signal,maxLongEdge,captureScope),clear:clearPublicPicture,present:(packet:any)=>{
  if(disposed||!realtimeActive.value)return
  realtimeProjection.offer(packet);realtimeFrame.value=realtimeProjection.read(currentTime())
  publicFrame.value={...packet,result:{...packet,tracking:{personCountKnown:false,continuity:'Candidate'}}};publicPicture.value=false;serverFrameValid.value=packet.valid;startRealtimeRender()
 },onState:(state:any)=>{
  if(disposed||!realtimeActive.value)return;publicStatus.value=state;running.value=state.running
  if(state.error)error.value=state.error
  if(state.status==='Presented'){message.value=`高清连续播放 · ${Math.round(state.elapsedMs)}ms/帧 · 识别候选`;startRealtimeRender()}
 }})
if(publicMode){
 publicCapture=createPublicMonitorCapture({encode:fileToBase64})
 publicController=createPublicMonitorController({api:publicApi,capture:(signal:AbortSignal)=>document.hidden?null:publicCapture.read(video.value,currentTime(),signal),clear:clearPublicPicture,
  present:(frame:any,packet:any)=>{
   if(disposed)return
   if(source.value==='File'&&!publicAccurate.value&&!isPlaybackFrameCurrent(packet.sourceTime,currentTime())){clearPublicPicture();message.value='流畅预览中；当前画面没有同帧回执，人员与行为保持未知。';return}
   const canvas=trackingCanvas.value;if(!canvas)return;canvas.width=frame.width;canvas.height=frame.height;canvas.getContext('2d')!.drawImage(frame.surface,0,0)
   canvas.dataset.presentedSequence=String(packet.sequence);canvas.dataset.presentedPts=String(packet.sourceTime);canvas.dataset.presentedFramehash=packet.imageSha256;canvas.dataset.presentedTime=String(packet.sourceTime);canvas.dataset.imageSha256=packet.imageSha256
   publicFrame.value=packet;publicPicture.value=true;serverFrameValid.value=packet.result.valid;clock.value=packet.sourceTime;fit()
  },advance:async(time:number,signal:AbortSignal)=>{
   if(source.value!=='File'||!publicAccurate.value)return true
   const end=mediaDuration.value;if(end>0&&time+.2>=end)return false
   await seekPublic(time+.2,signal);return true
  },onState:(state:any)=>{
   if(disposed||realtimeActive.value)return;publicStatus.value=state;running.value=state.running;if(publicAccurate.value)playing.value=state.running
   if(state.error)error.value=state.error
   if(state.message)message.value=state.message
   else if(state.status==='Presented')message.value=`已显示原帧 ${duration(state.sourceTime)}；人员与行为是候选，未知不计正常。`
   else if(state.status==='Draining')message.value='正在等待本票原生任务排空，不会提前续开。'
  }})
}
// 只有等待门自己持有的播放意图可以恢复；迟到回执不能越过用户暂停、换源和会话代次。
async function syncTimelinePlayback(){
 if(fileFrameMode.value)return
 const v=video.value;if(!remoteMedia.value||!running.value||!v||disposed)return
 timelineGate.setMode(!serverTrackingMode.value&&accuracyPlayback.value?'accurate':'preview');timelineGate.progress(timeline.progress())
 const decision=timelineGate.decide(currentTime(),v.paused,timeline.hasWindow(currentTime()));timelineWaiting.value=decision.waiting
 if(decision.waiting)void timeline.refresh(currentTime())
 if(decision.action==='pause'){timelinePauseExpected=!v.paused;playback.pause();playing.value=false;return}
 if(decision.action!=='play'||timelineResuming||playbackBlocked.value)return
 const op=operation,generation=runGeneration;timelineResuming=true
 try{if(await playSafely(op,()=>running.value&&generation===runGeneration&&timelineGate.current(decision.epoch))){if(op===operation&&generation===runGeneration&&timelineGate.current(decision.epoch)){playing.value=true;startTimelineFrames()}}}
 finally{timelineResuming=false}
}
function onVideoPlay(event?:Event){if(!isCurrentMediaEvent(event,video.value))return;if(publicMode){mediaResumeWanted=true;armPublicMediaRecovery()}if(fileFrameMode.value){playback.pause();return}playing.value=true;if(running.value)startFastFaces();if(remoteMedia.value&&running.value)void syncTimelinePlayback()}
// 一次媒体打开只消费一次自动识别意图；暂停、切源、卸载会撤销，续票和时间事件不能重新开启。
function armMediaStart(op:number){pendingMediaStart={op,prepared:false}}
async function startPreparedMedia(op=operation,prepared=false){
 const intent=pendingMediaStart
 if(!intent||intent.op!==op||op!==operation||disposed)return
 if(prepared)intent.prepared=true
 if(!intent.prepared||!ready.value||playbackBlocked.value)return
 if(error.value){pendingMediaStart=null;return}
 pendingMediaStart=null;await start()
}
async function togglePlayback(){if(publicMode||realtimeActive.value){
 // 播放按钮由原生视频和用户意图决定；识别掉线/排空不能把“暂停”反向解释为再次开始。
 if(!video.value?.paused||running.value||publicStatus.value.loading)pause();else await start();return
}try{if(fileFrameMode.value){if(!running.value){await start();return}if(playing.value){nativeFile.pause();playing.value=false}else{playing.value=true;nativeFile.play()}return}if(remoteMedia.value&&running.value){if(timelineGate.wanted&&(timelineWaiting.value||!video.value?.paused)){timelineGate.intent(false);playback.invalidate();playback.pause();playing.value=false;timelineWaiting.value=false}else{timelineGate.intent(true);timeline.seek(currentTime());playbackBlocked.value=false;await syncTimelinePlayback()}return}if(analysisHold.held||!video.value?.paused){analysisHold.cancel();pause();playback.pause();playing.value=false}else{await playSafely();await startPreparedMedia()}}catch(e){fail(e)}}
// 显式查看已分析原时刻才进入同步等待；切换不跳过后台分析游标，不把旧结果贴到正在播放的画面。
function showAnalyzedFrame(){const v=video.value;if(!v||timelineProgress.value.through<0)return;accuracyPlayback.value=true;timelineGate.intent(true);v.currentTime=Math.max(0,timelineProgress.value.through-(timelineProgress.value.acceptedCount>1?1:0))}
let resumeAfterSeek:number|null=null
// 拖动期间保留用户自己的草稿。视频帧仍更新clock，但不能把原生range刚移动的值覆盖回去。
// pointerup/change可能连续到达；一次提交后清草稿，重复事件不再跳转，也不改变用户暂停意图。
function scrubValue(e:Event){const n=Number((e.target as HTMLInputElement).value);return Number.isFinite(n)?Math.max(0,Math.min(mediaDuration.value||0,n)):null}
function beginScrub(e:Event){scrubChanged=false;scrubDraft.value=scrubValue(e)}
function previewScrub(e:Event){const n=scrubValue(e);if(n===null){cancelScrub();return}scrubDraft.value=n;scrubChanged=true}
function cancelScrub(){scrubDraft.value=null;scrubChanged=false}
function scrub(_e:Event){
 const v=video.value,target=scrubDraft.value,changed=scrubChanged
 if(!v||target===null||!changed){cancelScrub();return}
 if(fileFrameMode.value){
  const next=Math.min(target,Math.max(0,mediaDuration.value-.4));result.value=null;serverFrameValid.value=false;latestBehavior.value=null
  // 拖动只变显示代次和请求位置；进度条回到实际成功呈现的PTS后才推进。
  nativeFile.seek(next,{playing:playing.value});timeline.seek(next);scrubChanged=false;return
 }
 resumeAfterSeek=analysisHold.held&&running.value?runGeneration:null;analysisHold.cancel();seekVersion++;controller?.abort()
 stopFastFaces();clearVisual();result.value=null;serverFrameValid.value=false
 clock.value=target;v.currentTime=target;cancelScrub()
}
function fail(e:unknown){error.value=e instanceof Error?e.message:String(e)}
function duration(v:unknown){if(typeof v!=='number'||!Number.isFinite(v))return '—';const s=Math.max(0,Math.floor(v));return `${Math.floor(s/3600).toString().padStart(2,'0')}:${Math.floor(s/60)%60<10?'0':''}${Math.floor(s/60)%60}:${(s%60).toString().padStart(2,'0')}`}
function percent(v:unknown){return typeof v==='number'&&Number.isFinite(v)?`${(v*100).toFixed(1)}%`:'—'}
function pointString(points:Point[]){return points.map(p=>`${p.x*svgSize.value.w},${p.y*svgSize.value.h}`).join(' ')}
function kindName(v:string){return ({Workstation:'工位',Restricted:'限制进入',NoPhotography:'禁止拍摄',Helmet:'安全帽'} as Record<string,string>)[v]||v}
function statusName(v:string){return ({Unknown:'待判断',Present:'有人',Absent:'无人'} as Record<string,string>)[v]||v}
function eventName(v:string){return ({PhoneUse:'疑似使用手机',NoHelmet:'疑似未戴安全帽',PossiblePhotography:'疑似拍摄',UnauthorizedEntry:'未授权进入',IdentityUnknown:'人员身份待核验',UnregisteredEntry:'未匹配登记人员（需复核）'} as Record<string,string>)[v]||v}
function fit(){const v=video.value,s=stage.value;if(!v||!s||!v.videoWidth&&!nativeFileFrame.value)return;const native=fileFramePicture.value?nativeFileFrame.value:null,width=publicMode&&publicFrame.value?publicFrame.value.result.width:native?.displayWidth||(trackingDisplay.value&&trackingFrame.value?trackingFrame.value.width:v.videoWidth),height=publicMode&&publicFrame.value?publicFrame.value.result.height:native?.displayHeight||(trackingDisplay.value&&trackingFrame.value?trackingFrame.value.height:v.videoHeight);if(!width||!height)return;svgSize.value={w:width,h:height};const scale=Math.min(s.clientWidth/width,s.clientHeight/height),w=width*scale,h=height*scale;overlayStyle.value={width:`${w}px`,height:`${h}px`,left:`${(s.clientWidth-w)/2}px`,top:`${(s.clientHeight-h)/2}px`}}
function onMetadata(event?:Event){if(!isCurrentMediaEvent(event,video.value))return;ready.value=true;mediaDuration.value=Number.isFinite(video.value?.duration)?video.value!.duration:0;fit();error.value='';void startPreparedMedia()}
function cancelUpload(){const transferring=!!uploadController;stopMedia();message.value=transferring?'上传已取消，未完成的分片将回收。':'已停止等待，已提交的录像可在录像库查看。'}
function stopMedia(){mediaProgressGuard.cancel();publicLoadAbort?.abort();publicLoadAbort=null;stopNativeFile();cancelScrub();historySummary.value=null;historySession.value='';closeCurrentSession();timeline.cancel();remoteMedia.value=null;timelineMessage.value='';cameraSource.stop();cameraBusy.value=false;mediaClock.reset();clock.value=0;playback.invalidate();playbackBlocked.value=false;resetLocal();serverOnline.value=false;uploadController?.abort();uploadController=null;uploading.value=false;clearTimeout(ticketTimer);pause();operation++;media?.getTracks().forEach(t=>t.stop());media=null;camera.value=false;peer?.close();peer=null;hlsPlayback.destroy();if(video.value){playback.pause();video.value.srcObject=null;video.value.removeAttribute('src');video.value.load()}if(sourceObject)URL.revokeObjectURL(sourceObject);sourceObject='';ready.value=false;playing.value=false;mediaDuration.value=0;session='';asset='';result.value=null;sequence=0;lastCaptured=-1}
async function activateCamera(target:string,switching=false){
  if(cameraBusy.value)return
  const resume=running.value||!camera.value;stopMedia();const op=operation;if(resume)armMediaStart(op);cameraOpeningOp=op;cameraBusy.value=true;error.value=''
  try{
    // 切换前先释放旧镜头；旧请求迟到、切换来源或退出页面时立即关闭新取得的轨道。
    const opened=await cameraSource.open(target,switching)
    if(op!==operation||disposed){opened.stream.getTracks().forEach((t:MediaStreamTrack)=>t.stop());return}
    media=opened.stream;cameraFacing.value=opened.facing;camera.value=true;await nextTick()
    if(op!==operation||disposed)return
    video.value!.srcObject=media
    const played=await playSafely(op)
    if(op!==operation||disposed)return
    // 摄像头已取得不等于浏览器允许播放；保留就绪意图供用户播放手势消费，暂停仍可撤销。
    if(pendingMediaStart?.op===op)pendingMediaStart.prepared=true
    if(!played)return
    ready.value=true;fit();await startPreparedMedia(op)
  }catch(e){if(op===operation&&(e as Error).name!=='AbortError'){stopMedia();error.value=cameraErrorMessage(e)}}
  finally{if(cameraOpeningOp===op)cameraBusy.value=false}
}
async function toggleCamera(){if(camera.value){stopMedia();return}await activateCamera(cameraFacing.value)}
async function switchCamera(){await activateCamera(cameraFacing.value==='environment'?'user':'environment',camera.value)}
async function chooseFile(event:Event){if(publicMode){requestLogin();return}const file=(event.target as HTMLInputElement).files?.[0];if(!file)return;stopMedia();const op=operation;armMediaStart(op);uploading.value=true;error.value='';const transfer=new AbortController();uploadController=transfer;try{message.value='正在上传私有录像，准备浏览器可播放版本…';const uploaded=await edgeRequest(edge.value,'/assets',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-File-Name':encodeURIComponent(file.name)},body:file,signal:transfer.signal});if(op!==operation||disposed||transfer.signal.aborted)return;asset=uploaded.id;await waitAsset(op)}catch(e){if(op===operation)fail(e)}finally{if(uploadController===transfer){uploadController=null;uploading.value=false}if(op===operation)(event.target as HTMLInputElement).value=''}}
// 我的录像与管理员文件登记属于不同权限；后者只在主动展开时读取，错误不污染播放状态。
function closeLibrary(){library.value=false;libraryGeneration++;libraryLoading.value=false;importsLoading.value=false}
async function loadLibrary(){
 if(publicMode){requestLogin();return}
 if(library.value){closeLibrary();return}
 library.value=true;const generation=++libraryGeneration,target=edge.value
 libraryError.value='';importError.value='';mediaLibrary.value=[];importedMedia.value=[];importsLoaded.value=false;libraryLoading.value=true
 const current=()=>library.value&&!disposed&&generation===libraryGeneration&&target===edge.value
 try{const rows=await edgeRequest(target,'/assets');if(current())mediaLibrary.value=rows}
 catch(e){if(current())libraryError.value=e instanceof Error?e.message:String(e)}
 finally{if(current())libraryLoading.value=false}
}
async function loadImports(event:Event){
 if(!(event.currentTarget as HTMLDetailsElement)?.open||!library.value||importsLoading.value)return
 const generation=libraryGeneration,target=edge.value,current=()=>library.value&&!disposed&&generation===libraryGeneration&&target===edge.value
 importsLoading.value=true;importError.value='';importedMedia.value=[];importsLoaded.value=false
 try{const rows=await edgeRequest(target,'/imports');if(current()){importedMedia.value=rows;importsLoaded.value=true}}
 catch(e){if(current())importError.value=e instanceof Error?e.message:String(e)}
 finally{if(current())importsLoading.value=false}
}
async function openAsset(id:string){
 stopMedia();const op=operation;armMediaStart(op);asset=id;closeLibrary();error.value=''
 // 新打开动作只清除先前错误；本次读取、票据或解码失败保留，迟到旧动作不能开启新会话。
 try{if(edge.value==='platform'||!await openTrustedRecording(id,op))await waitAsset(op);return op===operation&&!disposed&&!error.value}
 catch(e){if(op===operation)fail(e);return false}
}
async function openTrustedRecording(id:string,op:number,historical=false){
 if(edge.value==='platform')return false
 if(!capabilities.value)await checkService()
 if(op!==operation||disposed)return true
 if(capabilities.value?.timelineReady!==true)return false
 const described=await mediaAction('Describe',{AssetId:id});if(op!==operation||disposed)return true
 if(described.registered!==true)return false
 if(described.assetId!==id||!/^https:\/\//.test(described.playbackUrl||''))throw Error('可信录像地址无效')
 // 历史投影只作查看；再次识别新建本人会话，不猜旧代次或把不同观察片段混算考勤。
 if(historical){closeCurrentSession();revision=0;sequence=0;lastCaptured=-1;message.value='已打开历史录像；重新识别将创建新的巡检会话。'}
 remoteMedia.value=described;video.value!.crossOrigin='anonymous';video.value!.src=described.playbackUrl
 if(fileFrameMode.value){ready.value=true;mediaDuration.value=described.duration;playback.pause()}
 if(historical||!fileFrameMode.value&&!accuracyPlayback.value)await playSafely(op);await startPreparedMedia(op,true);return true
}
async function importAsset(key:string){stopMedia();const op=operation;armMediaStart(op);error.value='';uploading.value=true;closeLibrary();try{const r=await edgeRequest(edge.value,'/imports/'+key,{method:'POST'});if(op!==operation)return;asset=r.id;message.value='已载入登记录像，正在转码；原件保持不变。';await waitAsset(op)}catch(e){if(op===operation)fail(e)}finally{uploading.value=false}}
async function cancelAsset(id:string){try{const r=await edgeRequest(edge.value,`/uploads/${id}/cancel`,{method:'POST'});const a=mediaLibrary.value.find(a=>a.id===id);if(a)a.status=r.status;message.value=r.cancelled?'未完成上传已取消，分片已回收。':'录像已经提交处理，可稍后在录像库查看。'}catch(e){fail(e)}}
async function deleteAsset(id:string){try{await edgeRequest(edge.value,'/assets/'+id,{method:'DELETE'});mediaLibrary.value=mediaLibrary.value.filter(a=>a.id!==id);if(asset===id)stopMedia()}catch(e){fail(e)}}
async function waitAsset(op:number){const started=Date.now();while(op===operation&&!disposed){const r=await edgeRequest(edge.value,`/assets/${asset}`);if(r.status==='Failed')throw Error(r.error||'录像转换失败');if(r.status==='Ready'){const ticket=await edgeRequest(edge.value,`/assets/${asset}/ticket`,{method:'POST'});if(op!==operation)return;if(ticket.format==='hls')await attachHls(edgeBase(edge.value)+ticket.path,op);else video.value!.src=edgeBase(edge.value)+ticket.path;await playSafely(op);if(op!==operation)return;if(!playbackBlocked.value)message.value=`录像时长 ${duration(r.duration)}，默认识别全画面。`;scheduleTicketRenewal(op);await startPreparedMedia(op,true);return}if(Date.now()-started>30*60*1000)throw Error('录像准备超过30分钟，可稍后重新查询');await new Promise(r=>setTimeout(r,1000))}}
// 短期播放票据续期时保留媒体位置；重新加载的区间标记未知，避免制造离岗。
function scheduleTicketRenewal(op:number){clearTimeout(ticketTimer);ticketTimer=window.setTimeout(async()=>{if(op!==operation||disposed||!asset)return;try{const v=video.value!,time=v.currentTime,wasPlaying=!v.paused;const ticket=await edgeRequest(edge.value,`/assets/${asset}/ticket`,{method:'POST'});if(op!==operation)return;const url=edgeBase(edge.value)+ticket.path;if(ticket.format==='hls'&&hlsPlayback.renew(url)){scheduleTicketRenewal(op);return}discontinuity=true;v.addEventListener('loadedmetadata',()=>{if(op===operation){v.currentTime=time;if(wasPlaying)void playSafely(op)}},{once:true});if(ticket.format==='hls')await attachHls(url,op);else v.src=url;scheduleTicketRenewal(op)}catch(e){if(op===operation){pause();fail(e)}}},180000)}
async function loadStreams(){if(publicMode)return;try{registeredStreams.value=await edgeRequest(edge.value,'/streams');registeredStream.value=registeredStreams.value[0]?.id||''}catch(e){fail(e)}}
async function attachHls(url:string,op=operation){await hlsPlayback.attach(url,()=>op===operation&&!disposed)}
async function openRegistered(op:number,renew=false){try{const id=registeredStream.value;const ticket=await edgeRequest(edge.value,`/streams/${id}/ticket`,{method:'POST'});if(op!==operation)return;const url=edgeBase(edge.value)+ticket.path;if(!renew||!hlsPlayback.renew(url)){discontinuity=true;await attachHls(url,op);await playSafely(op)}ticketTimer=window.setTimeout(()=>{if(op===operation)void openRegistered(op,true)},180000);if(op===operation&&!playbackBlocked.value)message.value='已连接登记的监控源。';if(!renew)await startPreparedMedia(op,true)}catch(e){if(op===operation)fail(e)}}
async function openGateway(){if(publicMode){requestLogin();return}stopMedia();const op=operation;armMediaStart(op);error.value='';try{if(registeredStream.value&&!streamUrl.value){await openRegistered(op);return}const u=new URL(streamUrl.value);if(u.protocol!=='https:'||u.username||u.password)throw Error('请使用不含摄像头密码的HTTPS网关播放地址');if(u.pathname.endsWith('/whep')){peer=new RTCPeerConnection();peer.addTransceiver('video',{direction:'recvonly'});peer.ontrack=e=>{if(op===operation){video.value!.srcObject=e.streams[0]||new MediaStream([e.track]);void playSafely(op).then(()=>startPreparedMedia(op,true))}};await peer.setLocalDescription(await peer.createOffer());await new Promise<void>((resolve,reject)=>{const p=peer!;if(p.iceGatheringState==='complete'){resolve();return}const timeout=setTimeout(()=>reject(Error('视频流ICE协商超时')),8000);p.addEventListener('icegatheringstatechange',()=>{if(p.iceGatheringState==='complete'){clearTimeout(timeout);resolve()}},{once:false})});if(op!==operation)return;const response=await fetch(u,{method:'POST',headers:{'Content-Type':'application/sdp'},body:peer.localDescription!.sdp});if(!response.ok)throw Error(`监控网关连接失败(${response.status})`);if(op!==operation)return;await peer!.setRemoteDescription({type:'answer',sdp:await response.text()})}else await attachHls(u.href,op);message.value='监控流已连接，等待画面与浏览器播放授权。';await playSafely(op);await startPreparedMedia(op,true)}catch(e){if(op===operation)fail(e)}}
let bootstrapGeneration=0
async function refreshSessions(){
 const generation=++bootstrapGeneration
 try{
  const r=await monitorAction('Bootstrap');if(disposed||generation!==bootstrapGeneration)return
  recentSessions.value=r.Sessions;canCaptureFaces.value=r.CanCaptureFaces===true;exampleVideos.value=Array.isArray(r.ExampleVideos)?r.ExampleVideos.filter((v:any)=>v&&typeof v.id==='string'&&typeof v.name==='string'):[]
  const previousRegistered=registeredEdge.value;registrationError.value=''
  try{registeredEdge.value=registerEdgeBase(r.EdgePublicBase)}catch{registeredEdge.value='';registrationError.value='系统登记的视觉地址无效，已撤销旧地址授权并回退默认连接。请管理员检查系统设置。'}
  edge.value=selectBootstrapEdge({current:edge.value,registered:registeredEdge.value,previousRegistered,fallback:defaultEdgeBase(),preference:connectionPreference,hostOrigin:location.origin})
 }catch(e){if(!disposed&&generation===bootstrapGeneration)fail(e)}
}
async function openExample(example:{id:string;name:string}){if(publicMode){await openPublicExample(example.id);return}examplesOpen.value=false;source.value='File';await nextTick();await openAsset(example.id)}
const serviceProbe=createServiceProbe((target:string,signal:AbortSignal)=>edgeRequest(target,'/capabilities',{signal}),(state:any)=>{if(!disposed){serviceChecking.value=state.checking;capabilities.value=state.capabilities;serviceError.value=state.error}})
function checkService():Promise<void>{if(publicMode)return bootstrapPublic();return serviceProbe.run(edge.value)}
async function restoreSession(){if(publicMode){requestLogin();return}if(!savedSession.value)return;stopMedia();const op=operation;error.value='';try{const row=await monitorAction('Read',{SessionNo:savedSession.value});if(op!==operation||disposed)return;source.value=row.SourceKind;rules.value=row.Rules;enableBehavior.value=row.Rules?.enableBehavior!==false;enableIdentity.value=row.Rules?.enableIdentity===true&&row.Rules?.identityConsent===true;captureFaces.value=row.Rules?.captureFaces!==false;await nextTick();if(disposed)return;asset=row.AssetId;session=row.Status==='Active'?row.SessionNo:'';revision=row.Revision;sequence=(row.Result?.sequence||0)+1;lastCaptured=row.Result?.time??-1;result.value=row.Result;discontinuity=true;if(source.value==='File'&&asset){const current=operation;if(await openTrustedRecording(asset,current,true)){const summary=await mediaAction('ReadSummary',{SessionNo:row.SessionNo});if(current!==operation||disposed)return;historySession.value=row.SessionNo;historySummary.value=summary;result.value=summary.result;serverFrameValid.value=false;message.value=summary.hasResult?'已读取原会话历史摘要；重新识别将新开会话。':'原会话尚无已接受的时间轴帧；重新识别将新开会话。'}else await waitAsset(current)}else message.value='规则与历史结果已恢复，请重新连接视频源。'}catch(e){fail(e)}}
async function ensureSession(){
  if(publicMode)throw Error('公开试用不创建正式巡检会话')
  const op=operation,generation=runGeneration,isCurrent=()=>op===operation&&generation===runGeneration&&!disposed
  if(session&&lastCaptured>=0&&currentTime()<lastCaptured-.1){const old=session;await monitorAction('Close',{SessionNo:old});if(!isCurrent())return;session='';result.value=null}
  if(session)return
  validateRules(rules.value);const id=createRequestId('monitor')
  const r=await monitorAction('Create',{SessionNo:id,Title:zoneName.value||'视频巡检',SourceKind:source.value,AssetId:asset,Rules:{...rules.value,enableBehavior:enableBehavior.value,enableIdentity:enableIdentity.value,identityConsent:enableIdentity.value,captureFaces:canCaptureFaces.value&&captureFaces.value}})
  // 切源或暂停时到达的创建结果不能覆盖新会话；已经落库的旧会话显式关闭。
  if(!isCurrent()){void sessionCloser.request(r.SessionNo);return}
  session=r.SessionNo;void refreshSessions();revision=r.Revision;sequence=0;lastCaptured=-1;discontinuity=true
}
function schedule(){if(publicMode)return;clearTimeout(timer);if(remoteMedia.value)return;if(running.value&&!disposed&&!document.hidden)timer=window.setTimeout(()=>void capture(false),captureBudget.delay())}
function savePacket(frame:any,action:string,op:number){const target=session,generation=runGeneration;const work=async()=>{if(op!==operation||generation!==runGeneration||disposed||target!==session||JSON.parse(frame.observation).session!==target)return null;const saved=await monitorAction(action,{SessionNo:target,Observation:frame.observation,Signature:frame.signature,ExpectedRevision:revision});if(op!==operation||disposed||target!==session)return null;revision=saved.Revision;if(generation!==runGeneration)return null;result.value=saved.Result;if(action==='Process')serverFrameValid.value=JSON.parse(frame.observation).valid!==false;return saved};const next=saveQueue.catch(()=>{}).then(work);saveQueue=next;return next}
async function reviewFrame(image:string,frame:any,op:number){
  if(reviewBusy.value||Date.now()-lastReviewAt<5000)return
  const abort=new AbortController(),generation=runGeneration,reviewEdge=edge.value;reviewController=abort;reviewBusy.value=true;lastReviewAt=Date.now();reviewStatus.value='Queued'
  const isCurrent=()=>op===operation&&generation===runGeneration&&!disposed&&!abort.signal.aborted
  try{
    const reviewed=await runBehaviorJob((path:string,options:any)=>edgeRequest(reviewEdge,path,{...options,headers:{'Content-Type':'application/json'}}),{...(frame.reviewFrameId?{reviewFrameId:frame.reviewFrameId}:{image}),observation:frame.observation,signature:frame.signature},{signal:abort.signal,onStatus:(state:any)=>{if(isCurrent())reviewStatus.value=state.status}})
    if(!isCurrent())return
    const saved=await savePacket(reviewed,'Review',op);if(!saved||!isCurrent())return
    try{latestBehavior.value=JSON.parse(reviewed.observation)}catch{}
    reviewError.value=reviewed.behaviorError||(!reviewed.behaviorModelReady?'行为模型未配置，本帧行为未知。':'')
    if(reviewError.value)message.value=reviewError.value
  }catch(e){if(isCurrent()&&(e as Error).name!=='AbortError'){reviewError.value='行为复核未完成：'+(e as Error).message;message.value=reviewError.value}}
  finally{if(reviewController===abort){reviewController=null;reviewBusy.value=false}}
}
async function capture(force=false){
  if(publicMode)return
  if(fileFrameMode.value){if(running.value&&nativeFileSession)nativeFile.seek(currentTime(),{playing:playing.value});else if(ready.value)await start();return}
  if(busy.value||!ready.value||document.hidden||(!force&&!running.value))return
  const v=video.value!;if((!force&&v.paused)||v.seeking||v.readyState<2){schedule();return}
  busy.value=true;const op=operation,frameSeek=seekVersion,generation=runGeneration
  const lease=source.value==='File'&&!force?analysisHold.begin({enabled:followAnalysis.value&&!serverTrackingMode.value}):null
  try{
    await ensureSession();if(op!==operation||generation!==runGeneration||disposed)return
    let time=currentTime();if(!force&&Math.abs(time-lastCaptured)<.3)return
    sampleVisual(time)
    let image=''
    if(!asset){const sample=await frameCapture.read(v,{clock:()=>currentTime(),onSnapshot:(canvas:HTMLCanvasElement,capturedTime:number)=>{if(localVisualFollowEnabled&&!serverTrackingMode.value&&!currentPersonSession){const gray=visualSampler.readCaptured(canvas,capturedTime);if(gray)visualFollower.push(gray)}}});time=sample.time;sceneMoving.value=source.value==='Camera'&&sample.moving;image=await fileToBase64(sample.blob as Blob)}
    if(op!==operation||generation!==runGeneration||disposed)return
    controller=new AbortController()
    const frame=await edgeRequest(edge.value,'/detect',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({image,time,session,assetId:asset||undefined,sequence:++sequence,discontinuity:discontinuity||sceneMoving.value,behavior:legacyBehaviorEnabled.value,identity:enableIdentity.value,consent:enableIdentity.value||(canCaptureFaces.value&&captureFaces.value),captureFaces:canCaptureFaces.value&&captureFaces.value}),signal:controller.signal})
    if(op!==operation||generation!==runGeneration||disposed||frameSeek!==seekVersion)return
    const saved=await savePacket(frame,'Process',op);if(!saved||generation!==runGeneration)return
    serverOnline.value=true;samplingState.value='Ready';captureBudget.success()
    if(frame.captureError)captureNotice.value=String(frame.captureError);else if(frame.captureStatus==='Completed')captureNotice.value=frame.samplesAdded?'已归档合格人脸；可到对象库命名。':'正在匹配本租户人脸图库；相同对象不会重复建档。'
    // 以已发送原帧的时间/sequence建立锚点，逐帧重放缓冲；禁止直接把旧框套到当前图。
    if(localVisualFollowEnabled&&!serverTrackingMode.value&&source.value!=='File'&&!currentPersonSession){visualFollower.anchor(saved.Result,serverFrameValid.value);followed.value=visualFollower.read(currentTime())}
    if(legacyBehaviorEnabled.value)void reviewFrame(image,frame,op)
    clock.value=currentTime();lastCaptured=time;discontinuity=false
    message.value=`已分析 ${duration(time)} · ${frame.elapsedMs}ms/帧${!frame.behaviorModelReady&&enableBehavior.value?' · 行为模型未配置，行为未知':''}`;error.value=''
   }catch(e){if(op===operation&&generation===runGeneration&&frameSeek===seekVersion&&!disposed&&(e as Error).name!=='AbortError'){
    serverFrameValid.value=false;if(!currentPersonSession)clearBodyVisual();captureBudget.fail()
    // 429只表示上一任务尚未排空；不制造有效观测，也不抹掉其它真实错误。
    if(isEdgeHttpError(e,429,'/detect'))samplingState.value='WaitingForNode'
    else{samplingState.value='Error';serverOnline.value=false;fail(e)}
  }}
  finally{await analysisHold.release(lease,()=>playSafely(op,()=>running.value&&generation===runGeneration),()=>op===operation&&generation===runGeneration&&frameSeek===seekVersion&&running.value&&!disposed&&!document.hidden);busy.value=false;controller=null;schedule()}
}
function onSeek(event?:Event){if(!isCurrentMediaEvent(event,video.value))return;if(realtimeActive.value){clock.value=currentTime();realtimeController.invalidate();return}if(publicMode){clock.value=currentTime();if(publicSeekDepth)return;if(publicResumeSeek){publicResumeSeek=false;void start()}return}if(fileFrameMode.value)return;stopFastFaces();clearVisual();if(remoteMedia.value){timelineReviewer.cancel();latestBehavior.value=null;reviewError.value='';reviewBusy.value=false;result.value=null;serverFrameValid.value=false;clock.value=currentTime();timeline.seek(clock.value);if(running.value){startFastFaces();void syncTimelinePlayback();startTimelineFrames()}return}const resume=resumeAfterSeek;resumeAfterSeek=null;analysisHold.cancel();seekVersion++;controller?.abort();discontinuity=true;clock.value=currentTime();if(session&&result.value&&clock.value<result.value.time-.1){const old=session;session='';revision=0;sequence=0;void sessionCloser.request(old)}lastCaptured=-1;resetLocal();if(running.value){startFastFaces();tickVisual()}if(resume!==null&&resume===runGeneration&&running.value&&source.value==='File')void playSafely(operation,()=>running.value&&resume===runGeneration)}
function onTrackingSeeking(event?:Event){if(!isCurrentMediaEvent(event,video.value))return;armPublicMediaRecovery();if(realtimeActive.value){realtimeController.invalidate();return}if(publicMode){if(!publicSeekDepth){if(realtimeActive.value){realtimeController.invalidate();return}publicResumeSeek=running.value;clearPublicPicture();void publicController.stop().catch(()=>{});}return}if(fileFrameMode.value)return;if(serverTrackingMode.value)stopServerTracking()}
function onVideoPause(event?:Event){if(!isCurrentMediaEvent(event,video.value))return;if(publicMode||realtimeActive.value){if(source.value==='Camera'||!publicAccurate.value)playing.value=false;return}if(fileFrameMode.value)return;if(analysisHold.held)return;if(serverTrackingMode.value)stopServerTracking();playing.value=false;if(remoteMedia.value&&running.value){if(timelinePauseExpected){timelinePauseExpected=false;return}if(!timelineGate.waiting)timelineGate.intent(false);return;}if(source.value==='File')discontinuity=true}
function seekEvent(time:number){if(fileFrameMode.value&&nativeFileSession){nativeFile.seek(Math.min(time,Math.max(0,mediaDuration.value-.4)),{playing:false});playing.value=false;timeline.seek(time);return}if(source.value==='File'&&video.value){pause();playback.pause();video.value.currentTime=time;onSeek()}}
function onVideoEnded(event?:Event){if(isCurrentMediaEvent(event,video.value))pause()}
function onVideoTimeUpdate(event?:Event){if(!isCurrentMediaEvent(event,video.value))return;if(!fileFrameMode.value&&video.value&&video.value.readyState>=2){clock.value=currentTime();if(publicMode&&!realtimeActive.value&&!publicAccurate.value&&publicFrame.value&&!isPlaybackFrameCurrent(publicFrame.value.sourceTime,clock.value))clearPublicPicture();}}
function mediaError(event?:Event){if(!isCurrentMediaEvent(event,video.value)||fileFrameMode.value)return;const wanted=mediaResumeWanted;error.value='录像读取或解码失败；可点击“恢复画面”按原进度重试。';pause();mediaResumeWanted=wanted;}
async function buildReport(){
 if(remoteMedia.value){
  const target=session||historySession.value;if(!target)throw Error('没有可导出的巡检会话')
  const through=historySummary.value?historySummary.value.throughTime:Math.min(remoteMedia.value.duration,currentTime())
  const summary=await mediaAction('ReadSummary',{SessionNo:target,ThroughTime:through})
  return {protocol:'VisionTimelineSummary/1',...summary,note:'只汇总截至指定时刻已接受的分析帧；标明范围与覆盖率，不代表全片或完整事件清单。候选需人工复核，不计正式违规。'}
 }
 return {protocol:'VisionMonitor/1',session,rules:rules.value,result:result.value,note:'仅统计有效观测时间；所有行为和身份事件需人工复核'}
}
async function exportReport(){try{const report=await buildReport();const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='视频巡检报告.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}catch(e){fail(e)}}
let hostHidden=false,backgroundPlayback:{operation:number;generation:number;wanted:boolean}|null=null
function visibilityChanged(){
 const invisible=document.hidden||hostHidden
 if(invisible){
  mediaProgressGuard.cancel();expanded.value=false
  if(!backgroundPlayback)backgroundPlayback={operation,generation:runGeneration,wanted:!video.value?.paused}
  // 隐藏只暂停送检/撤销框；不能把浏览器切页当作用户点击暂停或关闭媒体。
  realtimeController?.setVisible(false);clearPublicPicture();stopFastFaces()
 }else{
  realtimeController?.setVisible(true);fit()
  const prior=backgroundPlayback;backgroundPlayback=null
  if(prior&&prior.operation===operation&&prior.generation===runGeneration&&prior.wanted&&video.value?.paused)void playSafely(operation,()=>prior.generation===runGeneration)
  // 仍在播放的视频不会再触发play事件；前台恢复必须重新观察真实解码进度。
  if(video.value&&!video.value.paused)armPublicMediaRecovery()
  if(running.value){startFastFaces();startRealtimeRender();tickVisual();startTimelineFrames()}
 }
}
function hidden(){visibilityChanged()}
function hostState(e:Event){const state=(e as CustomEvent).detail?.appState;if(state==='afterhidden')hostHidden=true;else if(state==='aftershow')hostHidden=false;else return;visibilityChanged()}

// 所有端的人员与行为识别均由节点执行，避免移动浏览器持续占用 GPU/CPU。
const sceneMoving=ref(false),serverOnline=ref(false),selectedZone=ref('whole-frame'),latestBehavior=ref<any>(null)
const svgSize=ref({w:1280,h:720})
const behaviorStamp=computed(()=>currentBehavior.value?`原帧 ${duration(currentBehavior.value.time)}`:currentReviewState.value.status==='DetailInsufficient'?'细节不足':currentReviewState.value.status==='Failed'?'复核失败':['Submitting','Queued','Running'].includes(currentReviewState.value.status)?'当前帧识别中':reviewError.value?'待恢复':latestBehavior.value?duration(latestBehavior.value.time):reviewBusy.value?'复核中':'')
let runGeneration=0,seekVersion=0,resumeAfterDraw=false
const labelScale=computed(()=>svgSize.value.w/Math.max(1,parseFloat(overlayStyle.value.width||'0')||stage.value?.clientWidth||640))
// 人数、叠加框与工位事实共用同一份签名原帧结果。
const displayResult=computed(()=>result.value)
// 已绑定员工的工位只能读取节点核验后的统计，端侧匿名人员不能冒充该员工。
const stationZones=computed<any[]>(()=>rules.value.zones.filter(z=>z.kind==='Workstation').map(zone=>{const source=zone.personId?result.value:displayResult.value;return source?.zones?.find((z:any)=>z.id===zone.id)||{...zone,status:'Unknown',attendance:null,metricKind:zone.personId?'EmployeeAttendance':'Occupancy'};}))
const activeZone=computed<any>(()=>stationZones.value.find(z=>z.id===selectedZone.value)||stationZones.value[0])
const currentStation=computed(()=>currentZonePresence(currentLocation.value,rules.value.zones.find(zone=>zone.id===activeZone.value?.id)))
const stationPresence=computed(()=>publicMode?'待判断':fileFrameMode.value?(!running.value?'已暂停':currentPeopleCount.value===null?'待判断':currentPeopleCount.value?'定位有人':'本帧无人'):serverTrackingMode.value&&ready.value&&running.value?(currentPeopleCount.value===null?'待判断':currentPeopleCount.value?'定位有人':'本帧无人'):sceneMoving.value?'移动巡检':!ready.value?'待开始':!running.value?'已暂停':currentStation.value!==null?currentStation.value?'有人在位':'当前无人':currentPeopleCount.value===null?'待判断':!currentFrameFresh.value?'待复核':activeZone.value?.status==='Present'?'在岗':activeZone.value?.status==='Absent'?'离岗':'待判断')
// 人员数量与工位统计统一读取签名节点结果，端侧小模型不得独立宣布有人。
function legacyMobileFrameCurrent(time:unknown){return !mobileLowHeat||!playing.value&&video.value?.paused===true&&typeof time==='number'&&Number.isFinite(time)&&Math.abs(time-clock.value)<=1e-7&&Math.abs(time-currentTime())<=1e-7}
const trustedPeople=computed(()=>projectTrustedPeople(result.value,null,clock.value,serverOnline.value,serverFrameValid.value&&legacyMobileFrameCurrent(result.value?.time)&&(source.value!=='File'||isPlaybackFrameCurrent(result.value?.time,clock.value))))
// 录像默认连续播放；只在原帧时刻显示签名框，迟到结果不套在当前画面上。实时流由纹理证据跟随。
const liveFollow=computed(()=>localVisualFollowEnabled&&!fileFrameMode.value&&running.value&&serverOnline.value&&serverFrameValid.value&&followed.value?.sequence===result.value?.sequence&&Math.abs(clock.value-followed.value.time)<FOLLOW_LIMITS.freshSeconds?followed.value:null)
// 快脸与人员空结果冲突时只能撤销“无人”的展示，绝不据脸增加人数或修改签名考勤。
const freshFaceEvidence=computed(()=>localVisualFollowEnabled&&running.value&&Math.abs(clock.value-(fastFaceFollowing.value?.time??-100))<FOLLOW_LIMITS.freshSeconds&&(fastFaceFollowing.value?.people?.length||0)>0)
// 初次渲染早于异步建会话/节点回执；始终读取响应式帧，不能被普通局部session变量短路缓存空值。
const currentLocation=computed(()=>running.value&&!fileFrameMode.value&&!serverTrackingMode.value&&legacyMobileFrameCurrent(currentPersonFrame.value?.time)?projectCurrentPeople(currentPersonFrame.value,localVisualFollowEnabled?followed.value:null,clock.value):null)
const currentPeopleCount=computed<number|null>(()=>{if(realtimeActive.value)return realtimeFrame.value?.valid&&realtimeFrame.value.people.length?realtimeFrame.value.people.length:null;if(publicMode){if(realtimeActive.value)return realtimeFrame.value?.valid&&realtimeFrame.value.people.length?realtimeFrame.value.people.length:null;const r=publicFrame.value?.result;if(r?.valid!==true||!r.people.length&&r.faces?.length)return null;return r.people.length||r.tracking?.personCountKnown!==false?r.people.length:null;}if(fileFrameMode.value)return nativeFileRows.value.count;if(serverTrackingMode.value)return running.value?trackingRows.value.count:null;const count=currentLocation.value?currentLocation.value.count:source.value==='File'?(trustedPeople.value?.length??liveFollow.value?.people?.length??null):liveFollow.value?.people?.length??(trustedPeople.value?.length===0?0:null);return count===0&&freshFaceEvidence.value?null:count})
const livePresence=computed(()=>!ready.value?'待开始':!running.value?'已暂停':currentPeopleCount.value===null?'待判断':currentPeopleCount.value?'有人':'无人')
const absenceRows=computed<any[]>(()=>[...(activeZone.value?.absences||[]),...(activeZone.value?.openAbsence?[activeZone.value.openAbsence]:[])].slice(-6).reverse())
const recentEvents=computed<any[]>(()=>[...(result.value?.events||[]),...(result.value?.candidateEvents||[])].sort((a,b)=>b.time-a.time).slice(0,6))
// 原时刻签名框可直接显示；超过原帧短窗口后，必须有当前纹理证据才能继续跟随。
const visiblePeople=computed<any[]>(()=>realtimeActive.value?publicPeople.value:publicMode?publicPeople.value:fileFrameMode.value?nativeFileRows.value.people:serverTrackingMode.value?(running.value?decorateHelmetRows(trackingRows.value.people,currentHelmetCandidate.value):[]):currentLocation.value?.people||(source.value==='File'&&trustedPeople.value!==null?trustedPeople.value.map((p:any)=>({...p,displayBox:visualBox(p)})):liveFollow.value?.people||[]))
const currentFrameFresh=computed(()=>fileFrameMode.value?!!nativeFileFrame.value:serverTrackingMode.value?!!trackingFrame.value:trustedPeople.value!==null)
// 同一当前脸已经由真实人员跟随显示时避免重复框；快脸结果不反向参与人数计算。
const quickFaces=computed<any[]>(()=>{
 if(publicMode||realtimeActive.value)return publicFaces.value
 if(fileFrameMode.value)return nativeFileRows.value.faces
 if(serverTrackingMode.value)return running.value?trackingRows.value.faces:[]
 if(!localVisualFollowEnabled)return []
 if(!running.value||Math.abs(clock.value-(fastFaceFollowing.value?.time??-100))>=FOLLOW_LIMITS.freshSeconds)return []
 return (fastFaceFollowing.value?.people||[]).filter((face:any)=>!visiblePeople.value.some((person:any)=>{
  if(!(person.displayFaceVerified||person.faceBox))return false
  const a=face.displayBox,b=person.displayBox,overlap=Math.max(0,Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y))
  return overlap/(a.w*a.h+b.w*b.h-overlap)>.65
 }))
})
const occupancyDetail=computed(()=>`有效观测期间 · 覆盖 ${percent(displayResult.value?.coverage)}`)
function shortDuration(value:unknown){if(typeof value!=='number'||!Number.isFinite(value))return '—';const n=Math.max(0,Math.floor(value));return n<60?`${n}秒`:n<3600?`${Math.floor(n/60)}分${n%60}秒`:`${Math.floor(n/3600)}时${Math.floor(n/60)%60}分`}
function behaviorMetric(kind:string){
  if(publicMode||realtimeActive.value)return publicBehaviorMetric(kind)
  const frame=currentBehavior.value||latestBehavior.value,active=currentPersonFrame.value&&capabilities.value?.currentBehaviorJobsSupported===true,state=active?currentReviewState.value:null
  const rows=(frame?.detections||[]).filter((d:any)=>d.label==='person'),known=rows.filter((d:any)=>typeof d[kind]==='boolean'&&d.behaviorScore>=.8),positive=known.filter((d:any)=>kind==='helmet'?d[kind]===false:d[kind]===true).length
  if(!enableBehavior.value)return {value:'未开启',detail:'可在设置中开启',count:0}
  if(kind==='helmet'&&(helmetCandidateAvailable.value||currentHelmetCandidate.value)){
   if(currentHelmetCandidate.value)return {...helmetCandidateMetric(currentHelmetCandidate.value),detail:`原帧 ${duration(currentHelmetCandidate.value.binding.time)} · ${helmetCandidateMetric(currentHelmetCandidate.value).detail}`}
   return {value:'待判断',detail:helmetCandidateState.value.status==='Running'?'安全帽候选处理中 · 不挪用旧帧':helmetCandidateState.value.status==='Busy'?'节点忙 · 当前安全帽未知':helmetHistory.value?'当前原帧未知 · 历史候选见画面':'等待本原帧安全帽候选',count:0}
  }
  if(fileFrameMode.value&&capabilities.value?.helmetCandidateReady!==true&&(!frame||Math.abs(frame.time-clock.value)>.150001))return {value:'待判断',detail:'本原帧尚无行为复核结果',count:0}
  const capability=behaviorCapability(kind)
  if(!capability.ready)return {...capability,count:0}
  if(fileFrameMode.value&&(!frame||Math.abs(frame.time-clock.value)>.150001))return {value:'待判断',detail:'本原帧尚无行为复核结果',count:0}
  if(state?.status==='DetailInsufficient'&&!frame)return {value:'细节不足',detail:`${duration(state.sourceTime)} · 需更近画面`,count:0}
  if(state?.status==='Failed'&&!frame)return {value:'复核失败',detail:state.error,count:0}
  if(state&&['Submitting','Queued','Running'].includes(state.status)&&!frame)return {value:state.status==='Queued'?'排队中':'识别中',detail:`${duration(state.sourceTime)} · 当前原帧`,count:0}
  if(reviewError.value)return {value:'复核失败',detail:'打开服务设置查看原因',count:0}
  if(!rows.length)return {value:reviewBusy.value?(reviewStatus.value==='Queued'?'排队中':'复核中'):'待识别',detail:ready.value?'候选复核 · 结果需确认':'开始后自动监测',count:0}
  const stamp=duration(frame.time)
  if(!known.length)return {value:'待判断',detail:`原帧 ${stamp} · 细节不足`,count:0}
  return {value:positive?kind==='helmet'?`${positive}人疑似未戴`:`${positive}人疑似`:kind==='helmet'?'疑似已戴':'本帧未发现',detail:`原帧 ${stamp} · 候选待复核${known.length<rows.length?' · 部分未知':''}${reviewBusy.value?' · 更新中':''}`,count:positive}
}
function personLabel(person:any){
 const hat=person.helmetCandidate
 // 候选对象存在不代表已判断；只按明确状态及合法数值显示结论，Unknown与坏分数保留未知。
 const knownHat=hat&&['Helmet','NoHelmet'].includes(hat.state)&&typeof hat.score==='number'&&Number.isFinite(hat.score)&&hat.score>=0&&hat.score<=1
 const suffix=knownHat?` · ${hat.state==='NoHelmet'?'疑似未戴帽':'疑似已戴帽'} ${(hat.score*100).toFixed(0)}%`:''
 if(person.nativeDisplayOnly)return '人员'+suffix
 if(person.trackingOnly)return (person.subjectName||'目标 '+String(person.id).slice(0,6))+suffix
 const name=person.gallerySubjectName||person.subjectName||('未命名人员 '+String(person.id||'').replace(/^T/,''))
 return name+(person.phoneUse===true?' · 疑似手机':person.helmet===false?' · 疑似未戴帽':'')
}
function labelPosition(box:any){const scale=labelScale.value;return {x:Math.max(5*scale,Math.min(box.x*svgSize.value.w,svgSize.value.w-190*scale)),y:Math.max(36*scale,box.y*svgSize.value.h-27*scale)}}
function cornerPath(box:any){const x=box.x*svgSize.value.w,y=box.y*svgSize.value.h,w=box.w*svgSize.value.w,h=box.h*svgSize.value.h,a=Math.min(12*labelScale.value,w*.35,h*.25);return `M${x},${y+a}v${-a}h${a} M${x+w-a},${y}h${a}v${a} M${x+w},${y+h-a}v${a}h${-a} M${x+a},${y+h}h${-a}v${-a}`}
function resetLocal(){samplingState.value='Idle';clearVisual();frameCapture.reset();captureBudget.reset();latestBehavior.value=null;reviewError.value='';sceneMoving.value=false;serverFrameValid.value=false}
let drawAnchor:Point|null=null,drawPointer:number|null=null
function pointAt(event:PointerEvent):Point|null{const s=stage.value;if(!s)return null;const rect=s.getBoundingClientRect(),style=overlayStyle.value,w=parseFloat(style.width||'0'),h=parseFloat(style.height||'0');if(!w||!h)return null;const x=(event.clientX-rect.left-parseFloat(style.left||'0'))/w,y=(event.clientY-rect.top-parseFloat(style.top||'0'))/h;return x>=0&&x<=1&&y>=0&&y<=1?{x,y}:null}
function rectangle(a:Point,b:Point){const x1=Math.min(a.x,b.x),x2=Math.max(a.x,b.x),y1=Math.min(a.y,b.y),y2=Math.max(a.y,b.y);return [{x:x1,y:y1},{x:x2,y:y1},{x:x2,y:y2},{x:x1,y:y2}]}
function drawPoint(event:PointerEvent){if(!drawing.value||!ready.value)return;const p=pointAt(event);if(!p)return;drawPointer=event.pointerId;stage.value?.setPointerCapture(event.pointerId);if(drawAnchor&&draft.value.length===1){draft.value=rectangle(drawAnchor,p)}else{drawAnchor=p;draft.value=[p]}}
function moveDraw(event:PointerEvent){if(!drawing.value||event.pointerId!==drawPointer||!drawAnchor)return;const p=pointAt(event);if(p&&Math.hypot(p.x-drawAnchor.x,p.y-drawAnchor.y)>.01)draft.value=rectangle(drawAnchor,p)}
function endDraw(event:PointerEvent){if(drawPointer===event.pointerId){try{stage.value?.releasePointerCapture(event.pointerId)}catch{}drawPointer=null}}
async function beginDrawing(){if(publicMode){requestLogin();return}if(drawing.value){drawing.value=false;draft.value=[];return}resumeAfterDraw=running.value;pause();if(source.value==='File')playback.pause();drawing.value=true;draft.value=[];drawAnchor=null;settings.value=false;await nextTick();stage.value?.scrollIntoView({block:'center',behavior:'instant'})}
function finishZone(){
  try{if(draft.value.length!==4)throw Error('请拖动框选工位，或点选两个对角');const zone={id:createRequestId('zone'),name:zoneName.value||'工位一',kind:zoneKind.value,points:[...draft.value],...(zoneKind.value==='Workstation'&&zonePerson.value?{personId:zonePerson.value}:{})};const zones=rules.value.zones.filter(z=>!(z.automatic&&zone.kind==='Workstation'));validateRules({...rules.value,zones:[...zones,zone]});rules.value.zones=[...zones,zone];selectedZone.value=zone.id;drawing.value=false;draft.value=[];drawAnchor=null;message.value='工位已应用，接下来会自动记录在岗与离岗。';if(resumeAfterDraw)void nextTick().then(()=>start())}catch(e){fail(e)}
}
function removeZone(id:string){closeCurrentSession();rules.value.zones=withDefaultMonitoringRules({...rules.value,zones:rules.value.zones.filter(z=>z.id!==id)}).zones;session='';result.value=null;resetLocal()}
function resetToWholeFrame(){rules.value=withDefaultMonitoringRules({...rules.value,zones:[]}) as any;selectedZone.value='whole-frame';message.value='已恢复全画面巡检，无需画区。'}
function pause(){mediaProgressGuard.cancel();publicLoadAbort?.abort();publicLoadAbort=null;mediaResumeWanted=false;if(publicMode||realtimeActive.value){pendingMediaStart=null;runGeneration++;running.value=false;playing.value=false;publicResumeSeek=false;publicStatus.value={...publicStatus.value,loading:false};playback.pause();publicCapture?.close();realtimeCapture?.close();cancelAnimationFrame(realtimeRenderHandle);realtimeRenderHandle=0;void realtimeController?.stop().catch(()=>{});void publicController?.stop().catch(()=>{});return}nativeFile.pause();if(fileFrameMode.value)playing.value=false;stopFastFaces();timelinePauseExpected=false;timelineGate.reset();timelineWaiting.value=false;timelineReviewer.cancel();timeline.cancel();pendingMediaStart=null;if(analysisHold.held)playing.value=false;analysisHold.cancel();resumeAfterSeek=null;playback.invalidate();running.value=false;samplingState.value='Idle';clearTimeout(timer);clearVisual();runGeneration++;controller?.abort();controller=null;reviewController?.abort();reviewController=null;reviewBusy.value=false;discontinuity=true;serverFrameValid.value=false;frameCapture.reset()}
async function start(){
  if(!publicMode&&realtimeActive.value){await startPrivateRealtime();return}
  if(publicMode){await startPublic();return}
  pendingMediaStart=null
  if(!ready.value)return
  if(historySummary.value){historySummary.value=null;historySession.value='';result.value=null;resetLocal()}
  // 启动意图在等待渲染前编号；暂停会递增同一代次，迟到的 nextTick 不能重新开启识别。
  const op=operation,generation=++runGeneration;error.value='';settings.value=false;if(!rules.value.zones.length)rules.value=withDefaultMonitoringRules(rules.value) as any
  await nextTick();if(op!==operation||generation!==runGeneration||disposed)return;running.value=true;samplingState.value='Idle';captureBudget.reset()
  if(fileFrameMode.value){playback.pause();playing.value=true}else if(remoteMedia.value&&accuracyPlayback.value&&!serverTrackingMode.value){timelinePauseExpected=!video.value?.paused;playback.pause();playing.value=false}else if(!await playSafely(op,()=>running.value&&generation===runGeneration)){if(op===operation&&generation===runGeneration)pause();return}
  if(op!==operation||disposed||!running.value||generation!==runGeneration)return
  message.value='正在开启实时识别，默认巡检整个画面。'
  try{await checkService();if(op!==operation||!running.value||generation!==runGeneration)return;if(realtimeActive.value){running.value=false;await startPrivateRealtime();return}if(!capabilities.value?.detectorReady)throw Error(serviceError.value||'识别服务正在连接，请稍后重试');await ensureSession();if(op!==operation||generation!==runGeneration)return;serverOnline.value=true;startFastFaces();tickVisual();if(remoteMedia.value){if(edge.value==='platform'||capabilities.value?.timelineTransport!=='direct')throw Error('可信录像时间轴需要已登记的 HTTPS 直连服务');timelineGate.start(!fileFrameMode.value&&!serverTrackingMode.value&&accuracyPlayback.value?'accurate':'preview');timeline.start(remoteMedia.value,session);if(fileFrameMode.value)startNativeFile();else{void syncTimelinePlayback();startTimelineFrames()}}else schedule()}catch(e){if(op===operation&&generation===runGeneration){serverOnline.value=false;pause();error.value=(e as Error).message+'；可打开“服务设置”检测连接。'}}
}

watch(serverTrackingMode,()=>{if(running.value){stopFastFaces();clearVisual();startFastFaces();tickVisual()}})
watch(fileFrameMode,enabled=>{if(!running.value)return;stopFastFaces();clearVisual();if(enabled)startNativeFile();else stopNativeFile()})
watch(accuracyPlayback,()=>{if(remoteMedia.value&&running.value)void syncTimelinePlayback()})
watch(source,()=>{stopMedia();if(source.value==='Gateway')void loadStreams()})
watch(remoteMedia,()=>{timelineProgress.value={through:-1,acceptedCount:0,status:'Idle'}},{flush:'sync'})
watch(edge,()=>{closeLibrary();stopMedia();serviceProbe.invalidate()},{flush:'sync'})
watch(settings,async open=>{if(open){if(publicMode)return;void checkService();try{employees.value=(await monitorAction('People')).People.filter((p:any)=>p.Kind==='Employee'&&Number(p.Enabled)===1)}catch{/* 普通用户无人员管理权限时仍可统计匿名工位占用。 */}}})
// 会话规则是服务端授权依据；变更勾选必须关闭旧会话，不能让新请求悄悄沿用旧授权。
watch([enableBehavior,enableIdentity,captureFaces,canCaptureFaces],()=>{if(!session&&!running.value)return;const resume=running.value;closeCurrentSession();pause();resetLocal();if(resume)void start()})
watch(rules,()=>{closeCurrentSession();pause();session='';result.value=null;resetLocal()},{deep:true})
onMounted(()=>{if(publicMode)void bootstrapPublic();else void refreshSessions().then(()=>checkService());resize=new ResizeObserver(fit);if(stage.value)resize.observe(stage.value);document.addEventListener('visibilitychange',hidden);window.addEventListener('appstate-change',hostState);window.addEventListener('pagehide',stopMedia)})
onUnmounted(()=>{disposed=true;publicBootstrapGeneration++;publicBootstrapRecovery?.close();cancelAnimationFrame(realtimeRenderHandle);realtimeRenderHandle=0;publicCapture?.close();realtimeCapture?.close();void realtimeController?.close().catch(()=>{});void publicController?.close().catch(()=>{});helmetReviewer.close();nativeFile.close();serverTracker.close();trackingCapture.close();serviceProbe.invalidate();stopMedia();frameCapture.close();visualSampler.close();currentVisualSampler.close();resize?.disconnect();document.removeEventListener('visibilitychange',hidden);window.removeEventListener('appstate-change',hostState);window.removeEventListener('pagehide',stopMedia)})

</script>
<style scoped src="./monitor-workbench.css"></style>
<style scoped src="./monitor-layout.css"></style>
<style scoped src="./monitor-console.css"></style>

<style scoped>
.stage.server-tracking-stage>video {opacity:0;pointer-events:none}
.tracking-picture {position:absolute;display:block;background:#030c14;pointer-events:none}
.monitor .overlay .helmet-head{fill:none;stroke:var(--mci-vision-hud-good);stroke-width:1.5;stroke-dasharray:4 3}
.monitor .overlay .risk .helmet-head{stroke:var(--mci-vision-hud-warning)}
.monitor .overlay .helmet-unassociated.bare .helmet-head{stroke:var(--mci-vision-hud-warning)}
.monitor .helmet-history{position:absolute;z-index:3;left:12px;bottom:12px;display:flex;align-items:center;gap:8px;max-width:calc(100% - 24px);min-height:44px;padding:5px 10px;border:1px solid var(--mci-vision-hud);background:var(--mci-vision-frame-raised);color:var(--mci-vision-frame-text);text-align:left;box-shadow:0 4px 15px #0005}
.helmet-history>svg{width:18px;flex:none;color:var(--mci-vision-hud)}.helmet-history>span{min-width:0}.helmet-history b,.helmet-history small{display:block;font-size:10px;line-height:1.4;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.helmet-history small{color:var(--mci-vision-frame-muted)}.helmet-history em{font-size:10px;font-style:normal;white-space:nowrap;color:var(--mci-vision-hud)}
.helmet-history-panel img{display:block;max-width:100%;max-height:55vh;object-fit:contain;background:#030c14}.helmet-history-panel .settings-body>strong{color:var(--mci-vision-accent)}
@media(max-width:800px){.monitor .helmet-history{left:7px;bottom:7px;max-width:calc(100% - 14px);padding:4px 7px;gap:5px}.helmet-history b,.helmet-history small,.helmet-history em{font-size:9px}.helmet-history em{max-width:60px;white-space:normal}}
</style>
