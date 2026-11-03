<template>
  <section class="vision-shell" data-testid="vision-workbench">
    <div class="vision-summary" aria-label="视觉识别概览">
      <article><span>识别对象</span><strong data-testid="subject-count">{{ dashboard.SubjectCount }}</strong><small>已启用</small></article>
      <article><span>视觉样本</span><strong data-testid="sample-count">{{ dashboard.SampleCount }}</strong><small>可参与匹配</small></article>
      <article><span>今日请求</span><strong>{{ dashboard.TodayCount }}</strong><small>图片与视频帧</small></article>
      <article class="pending"><span>AI 处理中</span><strong>{{ dashboard.PendingCount }}</strong><small>异步任务</small></article>
    </div>

    <div v-if="bootstrapError" class="vision-alert danger" role="alert" data-testid="bootstrap-error">
      <span aria-hidden="true">!</span>
      <div><strong>视觉服务暂时不可用</strong><p>{{ bootstrapError }}</p></div>
      <button type="button" @click="loadBootstrap">重新连接</button>
    </div>

    <div class="vision-workspace">
      <section class="vision-capture-card" aria-labelledby="capture-title">
        <div class="vision-card-head">
          <div>
            <p class="vision-kicker">LIVE INPUT</p>
            <h2 id="capture-title">采集与识别</h2>
          </div>
          <div class="vision-segmented" aria-label="识别模式">
            <button type="button" :class="{ active: mode === 'General' }" data-testid="mode-general" @click="setMode('General')">物体</button>
            <button type="button" :class="{ active: mode === 'Face' }" data-testid="mode-face" @click="setMode('Face')">人脸</button>
          </div>
        </div>

        <div
          class="vision-stage"
          :class="{ dragging: dragActive, scanning: busy, empty: !cameraActive && !previewUrl }"
          data-testid="capture-stage"
          @dragenter.prevent="dragActive = true"
          @dragover.prevent="dragActive = true"
          @dragleave.prevent="dragActive = false"
          @drop.prevent="handleDrop"
        >
          <video v-show="cameraActive" ref="videoElement" autoplay muted playsinline aria-label="实时摄像头画面"></video>
          <img v-if="!cameraActive && previewUrl" :src="previewUrl" alt="待识别图片预览" />
          <div v-if="!cameraActive && !previewUrl" class="vision-empty-state">
            <span class="vision-empty-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24"><path d="M4 7.5A2.5 2.5 0 0 1 6.5 5h2l1.2-1.5h4.6L15.5 5h2A2.5 2.5 0 0 1 20 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5v-9Z"/><circle cx="12" cy="12" r="3.3"/></svg>
            </span>
            <strong>把商品、物体或人脸置于画面中央</strong>
            <p>拖放 JPEG、PNG、WebP，或开启摄像头采集视频帧</p>
          </div>
          <div class="vision-reticle" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
          <div v-if="busy" class="vision-scan-line" aria-hidden="true"></div>
          <span v-if="cameraActive" class="vision-live-badge"><i></i> LIVE</span>
          <span v-if="selectedFile" class="vision-file-badge">{{ selectedFile.name }}</span>
        </div>
        <canvas ref="canvasElement" hidden></canvas>
        <input ref="fileInput" class="sr-only" type="file" accept="image/jpeg,image/png,image/webp" data-testid="recognize-file" @change="handleFileInput" />

        <div v-if="mode === 'Face'" class="vision-consent">
          <label>
            <input v-model="consentConfirmed" type="checkbox" data-testid="face-consent" />
            <span>已取得本人同意或其它合法授权，并遵守适用的人脸与生物识别数据规则</span>
          </label>
          <p>AI 回退仅描述可见事实，不会猜测真实身份；员工或关注人员身份只从本租户样本库匹配。</p>
        </div>

        <div class="vision-capture-actions">
          <button type="button" class="secondary" data-testid="upload-trigger" @click="fileInput?.click()">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5M5 14v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4"/></svg>
            上传图片
          </button>
          <button type="button" class="secondary" data-testid="camera-toggle" :data-camera-state="cameraActive ? 'on' : 'off'" @pointerdown="handleCameraPointerDown" @click="toggleCamera">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8Zm12 3 4-2v6l-4-2"/></svg>
            {{ cameraActive ? '关闭摄像头' : '开启摄像头' }}
          </button>
          <button
            type="button"
            class="primary"
            :disabled="busy || aiPendingInFlight || (!selectedFile && !cameraActive) || (mode === 'Face' && !consentConfirmed)"
            data-testid="recognize-submit"
            @click="recognizeCurrent(false, true)"
          >
            <span v-if="busy" class="button-spinner" aria-hidden="true"></span>
            {{ busy ? '正在比对…' : '立即识别' }}
          </button>
        </div>

        <div v-if="cameraActive" class="vision-live-control">
          <div>
            <strong>{{ liveEnabled ? '连续识别运行中' : '连续识别已暂停' }}</strong>
            <span>{{ liveMessage || `按 ${frameIntervalLabel} 秒抽取一帧，上一帧完成后再发送` }}</span>
          </div>
          <div class="vision-live-actions">
            <button v-if="liveEnabled" type="button" class="secondary compact" data-testid="camera-pause" @click="pauseContinuous">暂停识别</button>
            <button v-else type="button" class="secondary compact" data-testid="camera-resume" @click="resumeContinuous">继续识别</button>
          </div>
        </div>
      </section>

      <aside class="vision-result-card" aria-labelledby="result-title" aria-live="polite" data-testid="recognition-result">
        <div class="vision-card-head">
          <div><p class="vision-kicker">MATCH RESULT</p><h2 id="result-title">识别结果</h2></div>
          <span class="vision-source-pill" :class="sourceClass">{{ sourceLabel }}</span>
        </div>

        <div v-if="!result" class="vision-result-empty">
          <div class="vision-orbit" aria-hidden="true"><i></i><span></span></div>
          <strong>等待第一帧</strong>
          <p>系统先比对当前租户已录入的样本；没有命中时会立即返回状态，再异步调用平台 AI 引擎。</p>
        </div>

        <template v-else>
          <div class="vision-result-hero" :class="statusTone">
            <div class="vision-result-mark" aria-hidden="true">{{ resultMark }}</div>
            <div>
              <span>{{ statusLabel }}</span>
              <h3 data-testid="result-name">{{ resultName }}</h3>
              <p>{{ resultDescription }}</p>
            </div>
          </div>

          <div v-if="result.AiPending" class="vision-ai-progress" data-testid="ai-pending">
            <span class="button-spinner" aria-hidden="true"></span>
            <div><strong>数据库已匹配失败，正在 AI 模型识别</strong><p>画面已安全提交后台任务，页面会自动读取最终结果。</p></div>
          </div>

          <div class="vision-fact-grid" data-testid="vision-facts">
            <article><span>是否冰冻</span><strong>{{ frozenLabel(result.FrozenState) }}</strong><small>{{ sourceShort(result.AttributeSource) }}</small></article>
            <article><span>新鲜度</span><strong>{{ result.FreshnessPercent == null ? '—' : `${result.FreshnessPercent}%` }}</strong><small>{{ sourceShort(result.AttributeSource) }}</small></article>
            <article class="price"><span>预估价格</span><strong>{{ priceLabel(result) }}</strong><small>{{ sourceShort(result.PriceSource) }}</small></article>
          </div>

          <dl class="vision-result-details">
            <div><dt>结果来源</dt><dd>{{ sourceLabel }}</dd></div>
            <div><dt>{{ result.MatchSource === 'Database' ? '相似度' : '置信度' }}</dt><dd>{{ confidenceLabel }}</dd></div>
            <div><dt>识别模式</dt><dd>{{ result.Mode === 'Face' ? '人脸匹配' : '通用物体' }}</dd></div>
            <div><dt>处理耗时</dt><dd>{{ result.ElapsedMs || 0 }} ms</dd></div>
            <div><dt>目标数量</dt><dd>{{ result.DetectedItems?.length || 0 }}</dd></div>
            <div><dt>连续帧</dt><dd>{{ stabilityLabel }}</dd></div>
            <div><dt>本地模型</dt><dd class="mono">{{ result.ModelKey || '—' }}</dd></div>
            <div><dt>请求编号</dt><dd class="mono">{{ result.RequestId }}</dd></div>
          </dl>

          <p v-if="result.ErrorMessage" class="vision-inline-error" role="alert">{{ result.ErrorMessage }}</p>
        </template>

        <div class="vision-pipeline" data-testid="recognition-pipeline">
          <span :class="databaseStageClass"><i></i><b>{{ databaseStageLabel }}</b><small>租户样本库</small></span>
          <em aria-hidden="true">→</em>
          <span :class="aiStageClass"><i></i><b>{{ aiStageLabel }}</b><small>平台 AI 引擎</small></span>
        </div>
      </aside>

      <section class="vision-recent-card" aria-labelledby="recent-title" data-testid="recent-recognition">
        <div class="vision-card-head">
          <div><p class="vision-kicker">AUDIT TRAIL</p><h2 id="recent-title">最近识别</h2></div>
          <div class="vision-head-actions">
            <button type="button" class="text-button" data-testid="enrollment-open" @click="enrollOpen = true">录入样本</button>
            <button type="button" class="text-button" :disabled="refreshing" @click="refreshRecent">{{ refreshing ? '刷新中…' : '刷新' }}</button>
          </div>
        </div>
        <div class="vision-recent-list">
          <article v-for="item in recent" :key="item.RequestId" class="vision-recent-item">
            <button type="button" class="vision-thumb" :disabled="!item.ImageUrl" :aria-label="item.ImageUrl ? `查看 ${nameForResult(item)} 的识别画面` : '本次画面未保留'" @click="openHistoryImage(item)">
              <img v-if="item.ImageUrl" :src="item.ImageUrl" alt="" />
              <span v-else aria-hidden="true">无图</span>
            </button>
            <div class="vision-recent-copy">
              <div><strong>{{ nameForResult(item) }}</strong><span class="table-status" :class="statusClass(item.Status)">{{ sourceShort(item.MatchSource) }}</span></div>
              <p>{{ frozenLabel(item.FrozenState) }} · {{ item.FreshnessPercent == null ? '鲜度未判断' : `鲜度 ${item.FreshnessPercent}%` }} · {{ priceLabel(item) }}</p>
              <small>{{ item.RequestedAt || '—' }}</small>
            </div>
            <button type="button" class="vision-correct-button" :disabled="!isCorrectable(item)" :title="isCorrectable(item) ? '修正结果并可写入样本库' : '识别处理中，暂不能修正'" @click="openCorrection(item)">修正</button>
          </article>
          <p v-if="recent.length === 0" class="vision-recent-empty">暂无识别记录</p>
        </div>
      </section>
    </div>

    <div v-if="enrollOpen" class="vision-dialog-backdrop" role="presentation" @click.self="enrollOpen = false">
      <section class="vision-dialog vision-enroll-card" role="dialog" aria-modal="true" aria-labelledby="enroll-title" data-testid="enrollment-panel">
        <div class="vision-dialog-head"><div><p class="vision-kicker">TRUSTED SAMPLE</p><h2 id="enroll-title">录入新的视觉样本</h2></div><button type="button" aria-label="关闭" @click="enrollOpen = false">×</button></div>
        <form class="vision-enroll-form" @submit.prevent="submitEnrollment">
        <label>
          <span>识别对象</span>
          <select v-model="enrollSubjectId" data-testid="enroll-subject" required>
            <option value="">请选择已启用对象</option>
            <option v-for="subject in subjects" :key="subject.Id" :value="subject.Id">{{ subject.Name }} · {{ subject.CategoryName }}</option>
          </select>
        </label>
        <label>
          <span>样本图片</span>
          <input type="file" accept="image/jpeg,image/png,image/webp" data-testid="enroll-file" required @change="handleEnrollFile" />
        </label>
        <label><span>是否冰冻</span><select v-model="enrollFrozenState"><option value="Unknown">未标注</option><option value="Frozen">冰冻</option><option value="NotFrozen">非冰冻</option></select></label>
        <label><span>新鲜度(%)</span><input v-model="enrollFreshness" type="number" min="0" max="100" placeholder="非生鲜可留空" /></label>
        <label><span>预估价下限</span><input v-model="enrollPriceMin" type="number" min="0" step="0.01" /></label>
        <label><span>预估价上限</span><input v-model="enrollPriceMax" type="number" min="0" step="0.01" /></label>
        <label><span>计价单位</span><input v-model="enrollPriceUnit" placeholder="斤、个、台、件等" /></label>
        <label v-if="selectedEnrollSubject?.RecognitionMode === 'Face'" class="compact-check">
          <input v-model="enrollConsent" type="checkbox" data-testid="enroll-consent" />
          <span>已取得录入该人脸样本的合法授权</span>
        </label>
        <button type="submit" class="primary" :disabled="enrollBusy || !canEnroll" data-testid="enroll-submit">
          {{ enrollBusy ? '正在提取特征…' : '计算特征并录入' }}
        </button>
        <p v-if="enrollMessage" :class="['vision-enroll-message', enrollSuccess ? 'success' : 'danger']" role="status">{{ enrollMessage }}</p>
        </form>
      </section>
    </div>

    <div v-if="historyPreview" class="vision-dialog-backdrop" role="presentation" @click.self="historyPreview = null">
      <section class="vision-dialog vision-image-dialog" role="dialog" aria-modal="true" aria-label="历史识别画面">
        <div class="vision-dialog-head"><div><p class="vision-kicker">CAPTURED FRAME</p><h2>{{ nameForResult(historyPreview) }}</h2></div><button type="button" aria-label="关闭" @click="historyPreview = null">×</button></div>
        <img :src="historyPreview.ImageUrl" :alt="`${nameForResult(historyPreview)} 的历史识别画面`" />
        <p>{{ historyPreview.RequestedAt }} · {{ sourceShort(historyPreview.MatchSource) }}</p>
      </section>
    </div>

    <div v-if="correctionItem" class="vision-dialog-backdrop" role="presentation" @click.self="closeCorrection">
      <section class="vision-dialog vision-correction-dialog" role="dialog" aria-modal="true" aria-labelledby="correction-title" data-testid="correction-dialog">
        <div class="vision-dialog-head"><div><p class="vision-kicker">HUMAN REVIEW</p><h2 id="correction-title">修正识别结果</h2></div><button type="button" aria-label="关闭" @click="closeCorrection">×</button></div>
        <div class="vision-correction-summary"><img v-if="correctionItem.ImageUrl" :src="correctionItem.ImageUrl" alt="待修正识别画面" /><div><span>原结果</span><strong>{{ nameForResult(correctionItem) }}</strong><small>{{ sourceShort(correctionItem.MatchSource) }}</small></div></div>
        <form class="vision-correction-form" @submit.prevent="submitCorrection">
          <label class="wide"><span>正确对象</span><select v-model="correctionSubjectId" required><option value="">请选择正确对象</option><option v-for="subject in correctionSubjects" :key="subject.Id" :value="subject.Id">{{ subject.Name }} · {{ subject.CategoryName }}</option></select></label>
          <label><span>是否冰冻</span><select v-model="correctionFrozenState"><option value="Unknown">未判断</option><option value="Frozen">冰冻</option><option value="NotFrozen">非冰冻</option></select></label>
          <label><span>新鲜度(%)</span><input v-model="correctionFreshness" type="number" min="0" max="100" placeholder="可留空" /></label>
          <label><span>预估价下限</span><input v-model="correctionPriceMin" type="number" min="0" step="0.01" /></label>
          <label><span>预估价上限</span><input v-model="correctionPriceMax" type="number" min="0" step="0.01" /></label>
          <label><span>计价单位</span><input v-model="correctionPriceUnit" placeholder="斤、个、台、件等" /></label>
          <label class="wide"><span>纠错说明</span><input v-model="correctionNote" maxlength="500" placeholder="可选：说明原识别错误原因" /></label>
          <label class="compact-check wide"><input v-model="correctionSaveSample" type="checkbox" :disabled="!correctionItem.HasImage" /><span>同时把这张画面存入样本库，让下次优先数据库匹配</span></label>
          <label v-if="correctionItem.Mode === 'Face'" class="compact-check wide"><input v-model="correctionConsent" type="checkbox" /><span>已取得修正及录入该人脸的合法授权</span></label>
          <p v-if="correctionMessage" :class="['vision-enroll-message', correctionSuccess ? 'success' : 'danger', 'wide']" role="status">{{ correctionMessage }}</p>
          <div class="vision-dialog-actions wide"><button type="button" class="secondary" @click="closeCorrection">取消</button><button type="submit" class="primary" :disabled="correctionBusy || !correctionSubjectId || (correctionItem.Mode === 'Face' && !correctionConsent)">{{ correctionBusy ? '正在保存…' : correctionSaveSample ? '修正并存入样本' : '仅修正记录' }}</button></div>
        </form>
      </section>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { MicroiContext } from '../microi'
import type { MicroServiceRoute } from '../routes'
import {
  createRequestId,
  fileToBase64,
  isTerminalVisionStatus,
  runVision,
} from '../vision-api'
import type {
  VisionBootstrap,
  VisionDashboard,
  VisionEnrollment,
  VisionMode,
  VisionProfile,
  VisionRecognition,
  VisionStatus,
  VisionSubject,
} from '../vision-api'

defineProps<{ context: MicroiContext; route: MicroServiceRoute }>()

const emptyDashboard: VisionDashboard = { SubjectCount: 0, SampleCount: 0, PendingCount: 0, TodayCount: 0 }
const defaultProfile: VisionProfile = {
  ProfileKey: 'default', Name: '默认识别策略', GeneralModelKey: '', FaceModelKey: '',
  GeneralThreshold: .82, FaceThreshold: .86, TopK: 5, CandidateLimit: 1000, HnswEfSearch: 80,
  FrameIntervalMs: 1800, TemporalWindowSize: 5, TemporalMinimumVotes: 3, TemporalMinimumConfidence: .55,
  AiFallbackEnabled: 1, FaceAiFallbackEnabled: 1, AiModelName: '', RetainInputDays: 0, RetainFaceInput: 0,
}

const mode = ref<VisionMode>('General')
const dashboard = ref<VisionDashboard>({ ...emptyDashboard })
const profile = ref<VisionProfile>({ ...defaultProfile })
const recent = ref<VisionRecognition[]>([])
const subjects = ref<VisionSubject[]>([])
const result = ref<VisionRecognition | null>(null)
const bootstrapError = ref('')
const busy = ref(false)
const aiPendingInFlight = ref(false)
const refreshing = ref(false)
const dragActive = ref(false)
const selectedFile = ref<File | null>(null)
const previewUrl = ref('')
const fileInput = ref<HTMLInputElement | null>(null)
const videoElement = ref<HTMLVideoElement | null>(null)
const canvasElement = ref<HTMLCanvasElement | null>(null)
const cameraActive = ref(false)
const liveEnabled = ref(false)
const consentConfirmed = ref(false)
const enrollOpen = ref(false)
const enrollSubjectId = ref('')
const enrollFile = ref<File | null>(null)
const enrollConsent = ref(false)
const enrollBusy = ref(false)
const enrollMessage = ref('')
const enrollSuccess = ref(false)
const enrollFrozenState = ref('Unknown')
const enrollFreshness = ref('')
const enrollPriceMin = ref('')
const enrollPriceMax = ref('')
const enrollPriceUnit = ref('斤')
const historyPreview = ref<VisionRecognition | null>(null)
const correctionItem = ref<VisionRecognition | null>(null)
const correctionSubjectId = ref('')
const correctionFrozenState = ref('Unknown')
const correctionFreshness = ref('')
const correctionPriceMin = ref('')
const correctionPriceMax = ref('')
const correctionPriceUnit = ref('')
const correctionNote = ref('')
const correctionSaveSample = ref(true)
const correctionConsent = ref(false)
const correctionBusy = ref(false)
const correctionMessage = ref('')
const correctionSuccess = ref(false)
const recognitionPhase = ref<'idle' | 'database' | 'ai' | 'complete' | 'failed'>('idle')
let cameraStream: MediaStream | null = null
let cameraOpening = false
let cameraOperationToken = 0
let lastCameraPointerCloseAt = 0
let liveTimer: number | undefined
let resultPollToken = 0
let activePendingRequestId = ''
let streamSessionId = ''
let frameSequence = 0
let lastFrameFingerprint: number[] | null = null
let skippedFrameCount = 0
const liveMessage = ref('')

const selectedEnrollSubject = computed(() => subjects.value.find(item => item.Id === enrollSubjectId.value) || null)
const canEnroll = computed(() => Boolean(
  selectedEnrollSubject.value && enrollFile.value
  && (selectedEnrollSubject.value.RecognitionMode !== 'Face' || enrollConsent.value),
))
const correctionSubjects = computed(() => subjects.value.filter(item => item.RecognitionMode === correctionItem.value?.Mode))
const frameInterval = computed(() => Math.max(800, Math.min(10000, Number(profile.value.FrameIntervalMs || 1800))))
const frameIntervalLabel = computed(() => (frameInterval.value / 1000).toFixed(1))
const sourceLabel = computed(() => {
  if (!result.value) return '等待输入'
  if (result.value.MatchSource === 'Database') return '租户样本库'
  if (result.value.MatchSource === 'AI') return '平台 AI 引擎'
  if (result.value.MatchSource === 'Manual') return '人工修正'
  if (result.value.AiPending) return 'AI 识别中'
  return '未匹配'
})
const sourceClass = computed(() => {
  if (result.value?.MatchSource === 'Database') return 'database'
  if (result.value?.MatchSource === 'AI') return 'ai'
  if (result.value?.MatchSource === 'Manual') return 'manual'
  if (result.value?.AiPending) return 'pending'
  return ''
})
const resultName = computed(() => result.value?.Subject?.Name || result.value?.Ai?.Label || '未匹配到已知对象')
const resultDescription = computed(() => result.value?.Ai?.Description || result.value?.Subject?.CategoryName || statusDescription(result.value?.Status))
const resultMark = computed(() => result.value?.Status === 'Failed' ? '!' : result.value?.AiPending ? '…' : result.value?.MatchSource === 'None' ? '?' : '✓')
const statusTone = computed(() => result.value?.Status === 'Failed' || result.value?.Status === 'LowQuality' ? 'danger' : result.value?.AiPending ? 'pending' : result.value?.MatchSource === 'None' ? 'neutral' : 'success')
const statusLabel = computed(() => result.value ? labelForStatus(result.value.Status) : '等待识别')
const databaseStageLabel = computed(() => {
  if (recognitionPhase.value === 'database') return '数据库匹配中'
  if (result.value?.MatchSource === 'Database') return '数据库已命中'
  if (result.value?.MatchSource === 'Manual' && result.value.OriginalMatchSource === 'Database') return '原数据库结果已修正'
  if (result.value) return '数据库未命中'
  return '等待数据库匹配'
})
const databaseStageClass = computed(() => ({
  matching: recognitionPhase.value === 'database',
  success: result.value?.MatchSource === 'Database',
  failed: Boolean(result.value && result.value.MatchSource !== 'Database'),
}))
const aiStageLabel = computed(() => {
  if (recognitionPhase.value === 'ai' || result.value?.AiPending) return 'AI 模型识别中'
  if (result.value?.MatchSource === 'AI') return 'AI 模型已识别'
  if (result.value?.MatchSource === 'Manual') return '结果已人工修正'
  if (result.value?.MatchSource === 'Database') return '无需 AI 回退'
  if (result.value) return 'AI 未给出结果'
  return '等待数据库结果'
})
const aiStageClass = computed(() => ({
  matching: recognitionPhase.value === 'ai' || result.value?.AiPending,
  success: result.value?.MatchSource === 'AI' || result.value?.MatchSource === 'Manual',
  skipped: result.value?.MatchSource === 'Database',
  failed: Boolean(result.value && result.value.MatchSource === 'None' && !result.value.AiPending),
}))
const confidenceLabel = computed(() => {
  if (!result.value) return '—'
  const value = result.value.MatchSource === 'Database' ? result.value.LocalSimilarity : result.value.Confidence
  return `${Math.round(Number(value || 0) * 1000) / 10}%`
})
const stabilityLabel = computed(() => {
  const stability = result.value?.Stability
  if (!result.value?.StreamSessionId) return '单帧'
  if (!stability) return `第 ${result.value.FrameSequence || 0} 帧`
  const votes = Number(stability.Votes ?? stability.VoteCount ?? 0)
  const windowSize = Number(stability.WindowSize ?? stability.WindowCount ?? profile.value.TemporalWindowSize ?? 0)
  const requiredVotes = Number(stability.RequiredVotes ?? profile.value.TemporalMinimumVotes ?? 0)
  return stability.Stable
    ? `已稳定 · ${votes}/${windowSize}`
    : `投票中 · ${votes}/${requiredVotes}`
})

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error || '操作失败。')
}

async function loadBootstrap() {
  bootstrapError.value = ''
  try {
    const data = await runVision<VisionBootstrap>('Bootstrap')
    dashboard.value = data.Dashboard || { ...emptyDashboard }
    profile.value = data.Profile || { ...defaultProfile }
    recent.value = data.Recent || []
    await loadSubjects()
  } catch (error) {
    bootstrapError.value = errorText(error)
  }
}

async function loadSubjects() {
  try {
    subjects.value = await runVision<VisionSubject[]>('Subjects', {})
  } catch {
    subjects.value = []
  }
}

function setMode(value: VisionMode) {
  cancelPendingResultPoll()
  mode.value = value
  result.value = null
  recognitionPhase.value = 'idle'
  consentConfirmed.value = false
}

function selectFile(file: File) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    bootstrapError.value = '只支持 JPEG、PNG 或 WebP 图片。'
    return
  }
  if (file.size > 16 * 1024 * 1024) {
    bootstrapError.value = '图片不能超过 16 MB。'
    return
  }
  stopCamera()
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value)
  selectedFile.value = file
  previewUrl.value = URL.createObjectURL(file)
  bootstrapError.value = ''
  result.value = null
  recognitionPhase.value = 'idle'
}

function handleFileInput(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (file) selectFile(file)
}

function handleDrop(event: DragEvent) {
  dragActive.value = false
  const file = event.dataTransfer?.files?.[0]
  if (file) selectFile(file)
}

async function toggleCamera() {
  if (Date.now() - lastCameraPointerCloseAt < 700) return
  if (cameraActive.value || cameraOpening) {
    stopCamera()
    return
  }
  const operationToken = ++cameraOperationToken
  cameraOpening = true
  bootstrapError.value = ''
  let openingStream: MediaStream | null = null
  try {
    if (!window.isSecureContext && !['localhost', '127.0.0.1'].includes(window.location.hostname)) {
      throw new Error('手机摄像头需要 HTTPS 安全地址。')
    }
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('当前浏览器不支持摄像头采集。')
    openingStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    })
    if (operationToken !== cameraOperationToken) {
      releaseMediaStream(openingStream)
      return
    }
    if (!videoElement.value) throw new Error('摄像头画面容器未就绪。')
    cameraStream = openingStream
    videoElement.value.srcObject = openingStream
    await videoElement.value.play()
    if (operationToken !== cameraOperationToken) {
      if (cameraStream === openingStream) cameraStream = null
      releaseMediaStream(openingStream)
      try { videoElement.value.srcObject = null } catch { /* 已关闭的旧打开流程无需继续占用媒体源。 */ }
      return
    }
    if (previewUrl.value) URL.revokeObjectURL(previewUrl.value)
    previewUrl.value = ''
    selectedFile.value = null
    cameraActive.value = true
    streamSessionId = createRequestId('stream')
    frameSequence = 0
    lastFrameFingerprint = null
    skippedFrameCount = 0
    liveEnabled.value = true
    liveMessage.value = '摄像头已就绪，正在获取第一帧。'
    void recognizeCurrent(true, true)
  } catch (error) {
    if (operationToken !== cameraOperationToken) {
      releaseMediaStream(openingStream)
      return
    }
    stopCamera()
    bootstrapError.value = `无法开启摄像头：${errorText(error)}`
  } finally {
    if (operationToken === cameraOperationToken) cameraOpening = false
  }
}

function handleCameraPointerDown() {
  if (!cameraActive.value && !cameraOpening) return
  lastCameraPointerCloseAt = Date.now()
  stopCamera()
}

function stopCamera() {
  cameraOperationToken += 1
  cameraOpening = false
  cancelPendingResultPoll()
  liveEnabled.value = false
  clearLiveTimer()
  const stream = cameraStream
  cameraStream = null
  cameraActive.value = false
  streamSessionId = ''
  frameSequence = 0
  lastFrameFingerprint = null
  liveMessage.value = ''
  const video = videoElement.value
  if (video) {
    try { video.pause() } catch { /* 浏览器媒体实现不完整时仍须完成关闭状态切换。 */ }
    try { video.srcObject = null } catch { /* WebView 释放媒体源失败不阻断界面关闭。 */ }
  }
  releaseMediaStream(stream)
}

function releaseMediaStream(stream: MediaStream | null) {
  try {
    stream?.getTracks().forEach(track => {
      try { track.stop() } catch { /* 单条轨道释放失败不阻断其它轨道与响应式状态。 */ }
    })
  } catch {
    // 部分自动化/旧 WebView 的 MediaStream shim 可能不完整；状态已经安全复位。
  }
}

function clearLiveTimer() {
  if (liveTimer !== undefined) window.clearTimeout(liveTimer)
  liveTimer = undefined
}

function pauseContinuous() {
  liveEnabled.value = false
  clearLiveTimer()
  liveMessage.value = '已暂停；摄像头保持开启，不再上传视频帧。'
}

function resumeContinuous() {
  if (!cameraActive.value || liveEnabled.value) return
  liveEnabled.value = true
  liveMessage.value = '已继续，正在获取新画面。'
  void recognizeCurrent(true, true)
}

function scheduleNextFrame() {
  clearLiveTimer()
  if (!liveEnabled.value || !cameraActive.value || aiPendingInFlight.value) return
  liveTimer = window.setTimeout(() => { void recognizeCurrent(true) }, frameInterval.value)
}

function cancelPendingResultPoll() {
  resultPollToken += 1
  activePendingRequestId = ''
  aiPendingInFlight.value = false
}

async function captureCameraFrame(force = false): Promise<File | null> {
  const video = videoElement.value
  const canvas = canvasElement.value
  if (!video || !canvas || video.readyState < 2) throw new Error('摄像头画面尚未就绪。')
  const sourceWidth = Math.max(1, video.videoWidth)
  const sourceHeight = Math.max(1, video.videoHeight)
  const sample = document.createElement('canvas')
  sample.width = 12
  sample.height = 8
  const sampleContext = sample.getContext('2d', { willReadFrequently: true })
  if (!sampleContext) throw new Error('浏览器无法分析当前视频帧。')
  sampleContext.drawImage(video, 0, 0, sample.width, sample.height)
  const rgba = sampleContext.getImageData(0, 0, sample.width, sample.height).data
  const fingerprint: number[] = []
  for (let index = 0; index < rgba.length; index += 4) {
    fingerprint.push(Math.round((rgba[index]! * 3 + rgba[index + 1]! * 6 + rgba[index + 2]!) / 10))
  }
  if (!force && lastFrameFingerprint) {
    const delta = fingerprint.reduce((sum, value, index) => sum + Math.abs(value - (lastFrameFingerprint?.[index] || 0)), 0) / fingerprint.length
    if (delta < 4) {
      skippedFrameCount += 1
      liveMessage.value = `画面基本未变化，已在浏览器跳过 ${skippedFrameCount} 帧。`
      return null
    }
  }
  lastFrameFingerprint = fingerprint
  skippedFrameCount = 0
  const scale = Math.min(1, 960 / Math.max(sourceWidth, sourceHeight))
  canvas.width = Math.max(1, Math.round(sourceWidth * scale))
  canvas.height = Math.max(1, Math.round(sourceHeight * scale))
  const context2d = canvas.getContext('2d')
  if (!context2d) throw new Error('浏览器无法读取当前视频帧。')
  context2d.drawImage(video, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('视频帧编码失败。')), 'image/jpeg', .88))
  return new File([blob], `camera-${Date.now()}.jpg`, { type: 'image/jpeg' })
}

async function recognizeCurrent(fromLive: boolean, force = false) {
  if (busy.value) return
  if (aiPendingInFlight.value) {
    if (cameraActive.value) liveMessage.value = '上一帧仍在由 AI 识别，完成后才会采集下一帧。'
    return
  }
  if (mode.value === 'Face' && !consentConfirmed.value) {
    bootstrapError.value = '进行人脸识别前，请先确认已取得合法授权。'
    return
  }
  busy.value = true
  bootstrapError.value = ''
  resultPollToken += 1
  const currentPollToken = resultPollToken
  let submittedAiPending = false
  try {
    const file = cameraActive.value ? await captureCameraFrame(force) : selectedFile.value
    if (!file && cameraActive.value) return
    if (!file) throw new Error('请先上传图片或开启摄像头。')
    recognitionPhase.value = 'database'
    const requestId = createRequestId(fromLive ? 'frame' : 'vision')
    if (cameraActive.value) frameSequence += 1
    result.value = await runVision<VisionRecognition>('Recognize', {
      RequestId: requestId,
      FrameId: cameraActive.value ? requestId : '',
      StreamSessionId: cameraActive.value ? streamSessionId : '',
      FrameSequence: cameraActive.value ? frameSequence : 0,
      Continuous: fromLive,
      ResetStream: cameraActive.value && frameSequence === 1,
      Mode: mode.value,
      FileName: file.name,
      FileByteBase64: await fileToBase64(file),
      ConsentConfirmed: mode.value === 'Face' && consentConfirmed.value,
    })
    recognitionPhase.value = result.value.AiPending ? 'ai' : 'complete'
    upsertRecent(result.value)
    if (result.value.AiPending) {
      submittedAiPending = true
      activePendingRequestId = requestId
      aiPendingInFlight.value = true
      if (cameraActive.value) liveMessage.value = `第 ${frameSequence} 帧已提交 AI，等待结果后再采集下一帧。`
      void pollResult(requestId, currentPollToken)
    } else if (cameraActive.value) {
      liveMessage.value = result.value.Stability?.Stable
        ? `已形成稳定结果；第 ${frameSequence} 帧。`
        : `第 ${frameSequence} 帧已完成，正在连续投票。`
    }
    dashboard.value.TodayCount += 1
  } catch (error) {
    recognitionPhase.value = 'failed'
    bootstrapError.value = errorText(error)
    if (liveEnabled.value) liveEnabled.value = false
  } finally {
    busy.value = false
    if (!submittedAiPending && !aiPendingInFlight.value) scheduleNextFrame()
  }
}

async function pollResult(requestId: string, token: number) {
  let completed = false
  for (let attempt = 0; attempt < 60 && token === resultPollToken; attempt += 1) {
    await new Promise(resolve => window.setTimeout(resolve, 1500))
    if (token !== resultPollToken || activePendingRequestId !== requestId) return
    try {
      const current = await runVision<VisionRecognition>('Result', { RequestId: requestId })
      result.value = current
      recognitionPhase.value = current.AiPending ? 'ai' : 'complete'
      upsertRecent(current)
      if (isTerminalVisionStatus(current.Status)) {
        completed = true
        await refreshDashboard()
        break
      }
    } catch {
      // 短暂轮询失败不覆盖已呈现的 AiPending 状态。
    }
  }
  if (token !== resultPollToken || activePendingRequestId !== requestId) return
  activePendingRequestId = ''
  aiPendingInFlight.value = false
  if (completed) {
    if (cameraActive.value) liveMessage.value = `第 ${frameSequence} 帧 AI 识别完成，准备采集下一帧。`
    scheduleNextFrame()
    return
  }
  liveEnabled.value = false
  clearLiveTimer()
  liveMessage.value = 'AI 结果读取超时，连续识别已暂停。'
  bootstrapError.value = 'AI 识别任务已提交，但 90 秒内未返回最终结果；请刷新记录，或重新上传/继续采集新画面。'
}

function upsertRecent(item: VisionRecognition) {
  recent.value = [item, ...recent.value.filter(row => row.RequestId !== item.RequestId)].slice(0, 12)
}

async function refreshDashboard() {
  try { dashboard.value = await runVision<VisionDashboard>('Dashboard') } catch { /* 页面主流程不因统计失败中断 */ }
}

async function refreshRecent() {
  refreshing.value = true
  try {
    recent.value = await runVision<VisionRecognition[]>('Recent', { PageSize: 20 })
    await refreshDashboard()
  } catch (error) {
    bootstrapError.value = errorText(error)
  } finally {
    refreshing.value = false
  }
}

function handleEnrollFile(event: Event) {
  enrollFile.value = (event.target as HTMLInputElement).files?.[0] || null
  enrollMessage.value = ''
}

async function submitEnrollment() {
  const subject = selectedEnrollSubject.value
  if (!subject || !enrollFile.value || !canEnroll.value) return
  enrollBusy.value = true
  enrollMessage.value = ''
  try {
    const saved = await runVision<VisionEnrollment>('Enroll', {
      SubjectId: subject.Id,
      Mode: subject.RecognitionMode,
      FileName: enrollFile.value.name,
      FileByteBase64: await fileToBase64(enrollFile.value),
      ConsentConfirmed: subject.RecognitionMode === 'Face' && enrollConsent.value,
      Source: 'Manual',
      FrozenState: enrollFrozenState.value,
      FreshnessPercent: optionalNumber(enrollFreshness.value),
      EstimatedPriceMin: optionalNumber(enrollPriceMin.value),
      EstimatedPriceMax: optionalNumber(enrollPriceMax.value),
      PriceUnit: enrollPriceUnit.value,
      Currency: 'CNY',
    })
    enrollSuccess.value = true
    enrollMessage.value = `样本 ${saved.SampleNo} 已录入，质量分 ${Math.round(saved.QualityScore * 100)}%。`
    dashboard.value.SampleCount += 1
    enrollFile.value = null
    enrollFreshness.value = ''
    enrollPriceMin.value = ''
    enrollPriceMax.value = ''
  } catch (error) {
    enrollSuccess.value = false
    enrollMessage.value = errorText(error)
  } finally {
    enrollBusy.value = false
  }
}

function openHistoryImage(item: VisionRecognition) {
  if (item.ImageUrl) historyPreview.value = item
}

function isCorrectable(item: VisionRecognition): boolean {
  return isTerminalVisionStatus(item.Status)
}

function openCorrection(item: VisionRecognition) {
  correctionItem.value = item
  const matchingName = item.Subject?.Name || item.Ai?.Label || ''
  correctionSubjectId.value = item.Subject?.Id
    || subjects.value.find(subject => subject.RecognitionMode === item.Mode && subject.Name === matchingName)?.Id
    || ''
  correctionFrozenState.value = item.FrozenState || 'Unknown'
  correctionFreshness.value = item.FreshnessPercent == null ? '' : String(item.FreshnessPercent)
  correctionPriceMin.value = item.EstimatedPriceMin == null ? '' : String(item.EstimatedPriceMin)
  correctionPriceMax.value = item.EstimatedPriceMax == null ? '' : String(item.EstimatedPriceMax)
  correctionPriceUnit.value = item.PriceUnit || '斤'
  correctionNote.value = ''
  correctionSaveSample.value = Boolean(item.HasImage)
  correctionConsent.value = false
  correctionMessage.value = ''
  correctionSuccess.value = false
}

function closeCorrection() {
  if (correctionBusy.value) return
  correctionItem.value = null
  correctionMessage.value = ''
  correctionSuccess.value = false
}

async function submitCorrection() {
  const item = correctionItem.value
  if (!item || !correctionSubjectId.value) return
  correctionBusy.value = true
  correctionMessage.value = ''
  correctionSuccess.value = false
  try {
    const corrected = await runVision<VisionRecognition>('Correct', {
      RequestId: item.RequestId,
      SubjectId: correctionSubjectId.value,
      FrozenState: correctionFrozenState.value,
      FreshnessPercent: optionalNumber(correctionFreshness.value),
      EstimatedPriceMin: optionalNumber(correctionPriceMin.value),
      EstimatedPriceMax: optionalNumber(correctionPriceMax.value),
      PriceUnit: correctionPriceUnit.value,
      Currency: 'CNY',
      CorrectionNote: correctionNote.value,
      SaveAsSample: correctionSaveSample.value,
      ConsentConfirmed: item.Mode === 'Face' && correctionConsent.value,
    })
    upsertRecent(corrected)
    if (result.value?.RequestId === corrected.RequestId) {
      result.value = corrected
      recognitionPhase.value = 'complete'
    }
    correctionMessage.value = corrected.CorrectionStatus === 'Sampled'
      ? '已修正，并将该画面写入样本库。'
      : '识别记录已修正。'
    correctionSuccess.value = true
    await refreshDashboard()
  } catch (error) {
    correctionSuccess.value = false
    correctionMessage.value = errorText(error)
  } finally {
    correctionBusy.value = false
  }
}

function optionalNumber(value: string | number | null | undefined): number | null {
  if (value === '' || value === null || value === undefined) return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function frozenLabel(value?: string): string {
  if (value === 'Frozen') return '冰冻'
  if (value === 'NotFrozen') return '非冰冻'
  return '未判断'
}

function sourceShort(value?: string): string {
  if (value === 'Database') return '数据库'
  if (value === 'AI') return 'AI 模型'
  if (value === 'Manual') return '人工修正'
  return '未匹配'
}

function priceLabel(item: Pick<VisionRecognition, 'EstimatedPriceMin' | 'EstimatedPriceMax' | 'PriceUnit' | 'Currency'>): string {
  const minimum = item.EstimatedPriceMin
  const maximum = item.EstimatedPriceMax
  if (minimum == null && maximum == null) return '未估价'
  const symbol = item.Currency === 'CNY' || !item.Currency ? '¥' : `${item.Currency} `
  const amount = minimum != null && maximum != null && minimum !== maximum
    ? `${formatPrice(minimum)}–${formatPrice(maximum)}`
    : formatPrice(minimum ?? maximum ?? 0)
  return `${symbol}${amount}${item.PriceUnit ? `/${item.PriceUnit}` : ''}`
}

function formatPrice(value: number): string {
  return Number(value).toLocaleString('zh-CN', { maximumFractionDigits: 2 })
}

function labelForStatus(status: VisionStatus): string {
  return ({
    Received: '已接收', LocalMatched: '数据库命中', AiPending: 'AI 识别中', AiMatched: 'AI 已识别',
    Unmatched: '未匹配', LowQuality: '质量不足', Failed: '处理失败', ManualReview: '待人工复核', Corrected: '已人工修正',
  } as Record<VisionStatus, string>)[status] || status
}

function statusDescription(status?: VisionStatus): string {
  if (status === 'Received') return '已接收当前视频帧，正在等待连续帧投票形成稳定结论。'
  if (status === 'AiPending') return '样本库没有命中，正在通过平台 AI 引擎判断画面中的可见对象。'
  if (status === 'LowQuality') return '画面质量不足，请稳定摄像头、改善光照或更换图片。'
  if (status === 'Failed') return '本次识别未完成，请查看错误信息后重试。'
  return '当前租户样本库和已启用的识别策略均未给出可靠匹配。'
}

function nameForResult(item: VisionRecognition): string {
  return item.Subject?.Name || item.Ai?.Label || labelForStatus(item.Status)
}

function statusClass(status: VisionStatus): string {
  if (status === 'LocalMatched' || status === 'AiMatched' || status === 'Corrected') return 'success'
  if (status === 'AiPending') return 'pending'
  if (status === 'Failed' || status === 'LowQuality') return 'danger'
  return 'neutral'
}

watch(enrollSubjectId, () => { enrollConsent.value = false; enrollMessage.value = '' })
onMounted(() => { void loadBootstrap() })
onBeforeUnmount(() => {
  stopCamera()
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value)
})
</script>
<style scoped src="./image-console.css"></style>
