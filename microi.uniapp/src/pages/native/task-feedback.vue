<template>
  <mci-page-shell class="feedback-page" :style="mciTokenStyle" title="完成服务" :subtitle="taskNo" @back="goBack">
    <template #right><view v-if="!isPaymentTask" class="draft-action" hover-class="draft-action--pressed" @tap="savePageProgress"><text>存草稿</text></view></template>
    <mci-skeleton v-if="loading" type="form" :rows="7" />
    <scroll-view v-else class="feedback-scroll" :class="{'feedback-scroll--payment':isPaymentTask}" scroll-y>
      <view v-if="!isPaymentTask&&draftRestored" class="draft-tip"><view><text>{{ draftNotice }}</text><text>{{ draftTime }}</text></view><view @tap="discardDraft"><text>放弃</text></view></view>
      <view v-if="fileContextError" class="private-media-notice"><text>{{ fileContextError }}</text></view>
      <view class="summary-band"><image src="/static/xjy/repair/renwu.png" mode="aspectFit" /><view><text>{{ customer || '客户现场服务' }}</text><text>{{ taskNo || '售后任务' }}</text></view><text>{{ taskType || '服务' }}</text></view>

      <view v-if="requiresDeviceTasks" class="section-band device-tasks-section">
        <view class="section-heading"><view></view><text>设备任务</text><text class="section-heading__hint">{{ completedDeviceCount }}/{{ devices.length }} 已完成</text></view>
        <view v-if="devices.length" class="device-list"><view v-for="device in devices" :key="device.Id" class="device-row" hover-class="device-row--pressed" @tap="openDevice(device)"><image src="/static/xjy/business/shebei.png" mode="aspectFit" /><view><text>{{ device.name }}</text><text>{{ [device.model,device.code,device.position].filter(Boolean).join(' · ') }}</text></view><text :class="{complete:device.status==='已完成'}">{{ device.status }}</text><text>›</text></view></view>
        <view v-else class="device-empty"><text>当前任务没有逐台设备子任务，可直接填写服务汇总。</text></view>
      </view>

      <view class="section-band">
        <view class="section-heading"><view></view><text>服务汇总</text></view>
        <view v-if="isPaymentTask" class="amount-row"><text>收款金额</text><view><text>¥</text><input v-model="form.amount" type="digit" placeholder="0.00" :disabled="savingPayment||submitting||!paymentEditable" /></view></view>
        <view v-if="isPaymentTask" class="payment-dates">
          <view v-for="item in paymentDateFields" :key="item.name" class="payment-date-row">
            <view class="payment-date-label"><text>{{ item.label }}</text></view>
            <xjy-task-service-date v-model:date="form[item.model]" :label="item.label" :placeholder="item.field.placeholder" :disabled="savingPayment||submitting||!paymentEditable" />
          </view>
        </view>
        <template v-if="isPaymentTask">
          <text class="payment-process-label">收款过程</text>
          <view v-if="paymentError" class="payment-process-error"><text>{{ paymentError }}</text><text class="payment-process-action" @tap="reloadPaymentProgress">刷新并核对</text></view>
          <view v-if="paymentLocalDraft" class="payment-process-recovery"><text>发现未同步的本机填写内容</text><text class="payment-process-action" @tap="restorePaymentLocalDraft">查看并恢复</text></view>
          <view class="payment-timeline">
            <view v-for="item in paymentEntries" :key="item.Id" class="payment-timeline-item">
              <view class="payment-timeline-meta"><text>{{ item.SavedAt }} · {{ item.OperatorName || '操作人未记录' }}</text><text v-if="paymentEditable&&!paymentError" class="payment-process-action" @tap="startPaymentCorrection(item)">更正</text></view>
              <text v-if="item.Entry.Corrected" class="payment-timeline-kind">已更正</text>
              <text v-else-if="item.Entry.CorrectsId" class="payment-timeline-kind">更正 {{ item.Entry.OriginalSavedAt }} 的记录</text>
              <text v-else-if="item.Entry.Legacy" class="payment-timeline-kind">历史保存内容</text>
              <text class="payment-timeline-content">{{ item.Entry.Text }}</text>
              <view v-if="item.Entry.CorrectsId" class="payment-timeline-original"><text>原文：{{ item.Entry.OriginalText }}</text></view>
            </view>
            <view v-if="paymentOriginalContent" class="payment-timeline-item payment-timeline-item--legacy"><text class="payment-timeline-kind">已有收款说明 · 时间未记录</text><text class="payment-timeline-content">{{ paymentOriginalContent }}</text></view>
            <text v-if="paymentReady&&!paymentEntries.length&&!paymentOriginalContent" class="payment-process-hint">暂无收款跟进记录</text>
          </view>
          <view v-if="paymentHistoryCanExpand||paymentHistoryExpanded" class="payment-history-actions">
            <view v-if="paymentHistoryCanExpand" class="payment-history-more" role="button" :aria-expanded="paymentHistoryExpanded" hover-class="payment-history-more--pressed" @tap="loadMorePaymentHistory"><text>{{ paymentHistoryLoading?'正在读取…':paymentHistoryError?'读取失败，点击重试':'查看更多记录' }}</text></view>
            <view v-if="paymentHistoryExpanded" class="payment-history-more payment-history-collapse" role="button" aria-expanded="true" hover-class="payment-history-more--pressed" @tap="collapsePaymentHistory"><text>{{ paymentHistoryLoading?'正在展开…（点击收起）':'收起记录' }}</text></view>
          </view>
          <template v-if="paymentEditable">
            <view class="payment-entry-heading"><text>{{ paymentCorrectionId?'更正跟进记录':'本次收款跟进' }}</text><text v-if="paymentCorrectionId" class="payment-process-action" @tap="cancelPaymentCorrection">取消更正</text></view>
            <textarea v-model="paymentFollowupText" class="result-textarea result-textarea--payment" :disabled="savingPayment||submitting||!!paymentError" maxlength="1500" :placeholder="paymentCorrectionId?'修改所选跟进的内容，点击临时保存生效':'填写本次联系情况及后续安排，临时保存后加入上方记录'" />
            <view class="word-count"><text>{{ paymentFollowupText.length }}/1500</text></view>
          </template>
          <text v-else-if="paymentReady" class="payment-process-hint">任务已流转，收款过程只读</text>
        </template>
        <template v-else><textarea v-model="form.result" class="result-textarea" maxlength="1500" :placeholder="isFollowUpTask ? '请填写服务内容：客户基本情况、设备使用情况等' : '请填写现场处理过程、结果及后续建议'" /><view class="word-count"><text>{{ form.result.length }}/1500</text></view></template>
      </view>

      <view class="section-band">
        <view class="section-heading"><view></view><text>{{ isPaymentTask ? '上传发票' : '服务结果照片' }}</text><text class="section-heading__hint">最多 9 张</text></view>
        <view class="upload-block"><mci-media-uploader ref="photoUploader" v-model="form.photos" :max-count="9" :upload-path="`xjy/task-result/${taskId}/photos`" :file-context="taskFileContext('JieguoTP')" :readonly="mediaReadonly" @upload-state="paymentUploadStates.photos=$event" /></view>
        <view v-if="!mediaReadonly" class="watermark-command" hover-class="watermark-command--pressed" @tap="openWatermarkCamera"><image src="/static/xjy/watermarkCamera/camera.png" mode="aspectFit" /><text>使用现场水印相机拍摄</text><text>›</text></view>
      </view>

      <view class="section-band">
        <view class="section-heading"><view></view><text>服务视频</text><text class="section-heading__hint">最多 3 个</text></view>
        <view class="upload-block"><mci-media-uploader ref="videoUploader" v-model="form.videos" media-type="video" :max-count="3" :upload-path="`xjy/task-result/${taskId}/videos`" :file-context="taskFileContext('ShipinSC')" :readonly="mediaReadonly" @upload-state="paymentUploadStates.videos=$event" /></view>
      </view>

      <xjy-task-payment-order v-if="isPaymentTask" :task="task" @view-order="openPaymentOrder" />

      <view v-if="isFollowUpTask" class="section-band follow-up-section">
        <view class="section-heading"><view></view><text>回访信息</text></view>
        <view class="follow-type-row"><text class="follow-type-label">跟进方式</text>
          <mci-native-field v-if="followTypeOptions.length" class="follow-type-radio" :field="followTypeField"
            :model-value="selectedFollowType ? selectedFollowType.Value : form.followType" @update:model-value="selectFollowType" />
          <text v-else class="follow-type-empty">{{ followTypeLoading ? '加载中…' : '暂无跟进方式选项' }}</text>
        </view>
        <view v-if="followTypeError" class="follow-type-error" @tap="loadFollowTypeOptions"><text>{{ followTypeError }}，点击重试</text></view>
        <view v-for="item in followDateFields" :key="item.date" class="payment-date-row">
          <view class="payment-date-label"><text>{{ item.label }}</text></view>
          <template v-if="item.date==='nextDate'&&(!followupPlanReady||automaticNextFollowup)">
            <view class="next-followup-value"><text>{{ followupPlanLoading ? '正在读取下期回访计划…' : followupPlanError ? '下期回访计划读取失败' : followupPlan.NextTime || '暂无后续回访任务' }}</text></view>
            <view v-if="followupPlanError" class="follow-type-error next-followup-note" @tap="loadFollowupPlan"><text>{{ followupPlanError }}，点击重试</text></view>
            <text v-else-if="followupPlanReady" class="next-followup-note">{{ followupPlan.NextTaskNo ? `自动取自下期回访任务 ${followupPlan.NextTaskNo} 的计划服务时间` : followupPlan.Reason }}</text>
            <text v-if="nextFollowupOverdue" class="next-followup-note">下一期计划早于本次实际跟进时间，请及时安排回访。</text>
          </template>
          <template v-else>
            <xjy-task-service-date v-model:date="form[item.date]" v-model:time="form[item.time]" show-time :label="item.label" />
            <text v-if="item.date==='nextDate'" class="next-followup-note">{{ followupPlan.Reason }}</text>
          </template>
        </view>
      </view>

      <view class="quality-note"><view></view><text>{{ requiresDeviceTasks ? '提交前系统会再次检查所有设备任务。' : '' }}提交成功后进入商家验收，失败时当前内容会自动保留为草稿。</text></view>
      <view class="safe-space"></view>
    </scroll-view>
    <view class="bottom-bar" :class="{'bottom-bar--payment':isPaymentTask}">
      <view class="bottom-button bottom-button--plain" hover-class="bottom-button--pressed" @tap="openFullForm"><text>完整信息</text></view>
      <view v-if="isPaymentTask" class="bottom-button bottom-button--save" :class="{disabled:submitting||loading||savingPayment||!paymentReady||!paymentEditable||!!paymentError}" hover-class="bottom-button--pressed" @tap="savePaymentProgress"><text>{{ savingPayment?'保存中…':'临时保存' }}</text></view>
      <view class="bottom-button bottom-button--primary" :class="{disabled:submitting||loading||savingPayment||(isPaymentTask&&(!paymentReady||!paymentEditable||!!paymentError))||(isFollowUpTask&&(!followupPlanReady||followupPlanLoading))}" hover-class="bottom-button--pressed" @tap="submit"><text>{{ submitting?'正在提交':'完成并提交' }}</text></view>
    </view>
  </mci-page-shell>
</template>

<script>
import { buildFriendShare, buildTimelineShare } from '@/utils/share.js'
import { themeMixin } from '@/utils/theme.js'
import { V8, post } from '@/utils/request.js'
import { findMenu, openForm, requireLogin } from '@/platform/business-runtime.js'
import { initializeAuthenticatedPage } from '@/platform/login-navigation.mjs'
import { loadNativeFormDefinition } from '@/platform/native-form.js'
import { loadTask, loadTaskDevices, readTaskDraft, removeTaskDraft, runTaskAction, writeTaskDraft } from '@/utils/xjy-task.js'
import XjyTaskPaymentOrder from '@/tenants/xjy/components/task-payment-order.vue'
import XjyTaskServiceDate from '@/tenants/xjy/components/task-service-date.vue'
import { paymentValues, paymentForm, paymentRequestId } from '@/tenants/xjy/payment-progress.mjs'
import { taskDraftMediaStore } from '@/tenants/xjy/task-draft-media.mjs'
import { getUser } from '@/utils/request.js'
import { invalidateTask } from '@/utils/xjy-task.js'

const TASK_TABLE = 'Diy_ShouhouDD'
const TASK_FILE_FIELDS = ['JieguoTP', 'ShipinSC']
const EMPTY_PRIVATE_FILE_CONTEXT = Object.freeze({ private: true, failClosed: true })

export default {
  components: { XjyTaskPaymentOrder, XjyTaskServiceDate },
  onShareAppMessage() { return buildFriendShare(this, 'pages/native/task-feedback') },
  onShareTimeline() { return buildTimelineShare(this, 'pages/native/task-feedback') },
  mixins:[themeMixin],
  data(){return{taskId:'',taskNo:'',customer:'',taskType:'',task:{},devices:[],form:{amount:'',expectedPaymentDate:'',invoiceDate:'',paymentReceivedDate:'',result:'',photos:'[]',videos:'[]',followType:'',followDate:'',followTime:'',nextDate:'',nextTime:''},loading:true,authInitialized:false,authInitializing:false,submitting:false,openingOrder:false,draftRestored:false,draftSavedAt:0,draftSource:'',savingDraft:false,draftMediaUrls:{},serverForm:null,fileContexts:{},fileContextError:'',followTypeOptions:[],followTypeLoading:false,followTypeError:'',followupPlan:{},followupPlanReady:false,followupPlanLoading:false,followupPlanError:'',followupPlanRequest:0,followupPlanDisposed:false,paymentReady:false,paymentEditable:false,paymentVersion:'',paymentSavedAt:'',paymentHistory:[],paymentHistoryInitialCount:0,paymentHistoryExpanded:false,paymentOriginalContent:'',paymentHistoryPage:1,paymentHistoryMore:false,paymentHistoryLoading:false,paymentHistoryError:'',paymentFollowupText:'',paymentCorrectionId:'',paymentError:'',paymentLocalDraft:null,paymentPending:null,savingPayment:false,paymentReadSequence:0,paymentDisposed:false,paymentUploadStates:{}}},
  computed:{
    paymentHasChanges(){return this.isPaymentTask&&this.paymentReady&&this.serverForm&&(!!this.paymentFollowupText.trim()||!!this.paymentCorrectionId||JSON.stringify(paymentValues(this.form))!==JSON.stringify(paymentValues(this.serverForm)))},
    paymentHistoryCanExpand(){return !this.paymentHistoryExpanded&&(this.paymentHistoryMore||this.paymentHistory.length>this.paymentHistoryInitialCount)},
    paymentEntries(){return (this.paymentHistoryExpanded?this.paymentHistory:this.paymentHistory.slice(0,this.paymentHistoryInitialCount)).filter(item=>item.Entry&&item.Entry.Text).slice().sort((a,b)=>{if(a.Entry.Sequence&&b.Entry.Sequence)return b.Entry.Sequence-a.Entry.Sequence;return String(b.SavedAt).localeCompare(String(a.SavedAt))||String(b.Id).localeCompare(String(a.Id))})},
    draftNotice(){return this.draftSource==='restored'?'已恢复未提交草稿':'已保存未提交草稿'},
    mediaReadonly(){return this.savingDraft||this.submitting||(this.isPaymentTask&&(this.savingPayment||!this.paymentEditable))},
    // 与后台售后表单 VisibleFunc 一致；未知类型保留设备流程，不能因无设备就误判任务类型。
    requiresDeviceTasks(){return !['回访','收款'].includes(this.taskType)},
    isPaymentTask(){return this.taskType==='收款'},
    // 服务日期统一使用原生 picker；三个业务日期独立保存，不借用打卡或完成时间。
    paymentDateFields(){return [
      {name:'YujiSKSJ',model:'expectedPaymentDate',label:'预计收款时间'},
      {name:'KaipiaoSJ',model:'invoiceDate',label:'开票时间'},
      {name:'ShoukuanDZSJ',model:'paymentReceivedDate',label:'收款到账时间'}
    ].map(item=>({...item,field:{Name:item.name,component:'DateTime',config:{DateTimeType:'date'},placeholder:`请选择${item.label}`}}))},
    isFollowUpTask(){return this.taskType==='回访'},
    automaticNextFollowup(){return this.followupPlanReady&&this.followupPlan.Mode==='auto'},
    nextFollowupOverdue(){return this.automaticNextFollowup&&!!this.form.nextDate&&!!this.form.followDate&&`${this.form.nextDate} ${this.form.nextTime}`<`${this.form.followDate} ${this.form.followTime}`},
    followDateFields(){return [
      {label:'跟进时间',date:'followDate',time:'followTime'},
      {label:'下次跟进时间',date:'nextDate',time:'nextTime'}
    ]},
    followTypeIndex(){return this.followTypeOptions.findIndex((item)=>item.Value===this.form.followType||item.Key===this.form.followType)},
    selectedFollowType(){return this.followTypeOptions[this.followTypeIndex]||null},
    // 与跟进记录表单共用 Radio 控件和平台字典，保持样式、选中态及保存文字一致。
    followTypeField(){return{Name:'GenjinFS',component:'Radio',config:{SelectSaveFormat:'Text'},options:this.followTypeOptions.map(item=>({value:item.Value,label:item.Value,raw:item}))}},
    completedDeviceCount(){return this.devices.filter((item)=>item.status==='已完成').length},
    devicesCompleted(){return this.devices.length===0||this.completedDeviceCount===this.devices.length},
    draftTime(){return this.draftSavedAt?new Date(this.draftSavedAt).toLocaleString():''}
  },
  onLoad(options){this.taskId=decodeURIComponent(options.taskId||'');this.taskNo=decodeURIComponent(options.taskNo||'');this.customer=decodeURIComponent(options.customer||'');this.taskType=decodeURIComponent(options.taskType||'');return this.initializeAfterLogin()},
  onShow(){this.openingOrder=false;if(!this.authInitialized)return this.initializeAfterLogin();if(!this.loading&&this.taskId){this.loadDevices(true);if(this.isFollowUpTask)this.loadFollowupPlan()}},
  onHide(){if(this.isPaymentTask&&this.paymentEditable&&!this.openingOrder&&!this.savingPayment&&!this.submitting&&(this.paymentHasChanges||this.paymentPending))this.saveDraft(false)},
  onUnload(){this.followupPlanDisposed=true;this.followupPlanRequest++;this.paymentDisposed=true;this.paymentReadSequence++},
  methods:{
    savePageProgress(){return this.isPaymentTask?this.savePaymentProgress():this.saveMediaDraft()},
    paymentDraftOwner(){return `${String((getUser()||{}).Id||'')}:${String(this.task.TenantId||'')}`},
    async paymentCall(payload){
      const result=await post('/apiengine/shouhoudd_payment_save',{Id:this.taskId,...payload},true)
      if(!result||Number(result.Code)!==1){const error=new Error(result&&result.Msg||'收款进度请求失败');error.reason=result&&result.Data&&result.Data.Reason;throw error}
      if(!result.Data||!result.Data.Version||!result.Data.Values)throw new Error('收款进度返回不完整，请重试')
      if(Number(result.Data.ProtocolVersion)<2||!result.Data.ProtocolVersion)throw new Error('收款跟进接口尚未更新，请稍后重试')
      return result.Data
    },
    applyPaymentProgress(data,replaceForm=true){
      this.paymentVersion=data.Version;this.paymentSavedAt=data.SavedAt||'';this.paymentHistory=data.History||[]
      this.paymentOriginalContent=data.OriginalContent||'';this.paymentHistoryPage=1;this.paymentHistoryMore=data.HistoryHasMore===true;this.paymentHistoryError=''
      this.paymentHistoryInitialCount=this.paymentHistory.length;this.paymentHistoryExpanded=false
      this.paymentEditable=data.CanEdit===true;this.paymentReady=true;this.paymentError=''
      this.serverForm=paymentForm(this.serverForm||this.form,data.Values)
      if(replaceForm)this.form=paymentForm(this.form,data.Values)
    },
    async loadMorePaymentHistory(){
      if(this.savingPayment||this.submitting||this.paymentHistoryLoading)return
      this.paymentHistoryExpanded=true;this.paymentHistoryError=''
      // 一次点击自动读完剩余页；收起保留缓存并停止后续读取，再展开接续未读页。
      if(!this.paymentHistoryMore)return
      const version=this.paymentVersion,sequence=this.paymentReadSequence
      this.paymentHistoryLoading=true;this.paymentHistoryError=''
      try{
        while(this.paymentHistoryMore&&this.paymentHistoryExpanded){
          const page=this.paymentHistoryPage+1
          const data=await this.paymentCall({Action:'History',HistoryPage:page,ExpectedVersion:version})
          if(this.paymentDisposed||sequence!==this.paymentReadSequence||version!==this.paymentVersion)return
          if(data.Version!==version)throw new Error('收款进度已更新，请刷新核对')
          const ids=new Set(this.paymentHistory.map(item=>item.Id))
          if(data.HistoryPage!==page||!Array.isArray(data.History)||typeof data.HistoryHasMore!=='boolean')throw new Error('历史记录返回不完整，请重试')
          const additions=data.History.filter(item=>!ids.has(item.Id))
          if(data.HistoryHasMore&&!additions.length)throw new Error('历史记录读取未完成，请重试')
          this.paymentHistory.push(...additions);this.paymentHistoryPage=page;this.paymentHistoryMore=data.HistoryHasMore
        }
      }catch(error){this.paymentHistoryExpanded=false;this.paymentHistoryError=error.message;uni.showToast({title:error.message||'历史读取失败，请重试',icon:'none'})}
      finally{this.paymentHistoryLoading=false}
    },
    collapsePaymentHistory(){this.paymentHistoryExpanded=false},
    async startPaymentCorrection(item){
      if(!this.paymentEditable||this.savingPayment||this.submitting||this.paymentPending)return
      if(this.paymentFollowupText.trim()){
        const answer=await new Promise(resolve=>uni.showModal({title:'切换到更正记录',content:'当前输入尚未保存，切换后将替换为所选记录。',confirmText:'切换',success:resolve,fail:()=>resolve({confirm:false})}))
        if(!answer.confirm||this.paymentDisposed)return
      }
      this.paymentCorrectionId=item.Id;this.paymentFollowupText=item.Entry.Text
    },
    async cancelPaymentCorrection(){
      if(this.savingPayment||this.submitting||this.paymentPending)return
      const answer=await new Promise(resolve=>uni.showModal({title:'取消更正',content:'放弃本次尚未保存的更正？原记录保持不变。',confirmText:'取消更正',success:resolve,fail:()=>resolve({confirm:false})}))
      if(answer.confirm&&!this.paymentDisposed){this.paymentCorrectionId='';this.paymentFollowupText=''}
    },
    restorePaymentEntry(draft){
      this.paymentFollowupText=typeof draft.paymentFollowupText==='string'?draft.paymentFollowupText:(draft.form&&draft.form.result!==this.serverForm.result?String(draft.form.result||''):'')
      this.paymentCorrectionId=draft.paymentCorrectionId||''
      // 本机存量整段草稿转入本次输入，不能覆盖当前服务器的汇总或历史。
      this.form.result=this.serverForm.result
    },
    async loadPaymentProgress(draft){
      const sequence=++this.paymentReadSequence,taskId=this.taskId
      this.paymentReady=false;this.paymentLocalDraft=null;this.paymentPending=null;this.paymentError='';this.paymentFollowupText='';this.paymentCorrectionId=''
      try{
        const data=await this.paymentCall({Action:'Read'})
        if(this.paymentDisposed||sequence!==this.paymentReadSequence||taskId!==this.taskId)return
        this.applyPaymentProgress(data)
        // 只有相同账号、相同服务器版本的本机草稿才自动恢复；旧草稿先交由用户核对。
        if(draft&&draft.savedAt&&draft.form&&this.paymentEditable){
          const sameOwner=draft.paymentOwner===this.paymentDraftOwner()
          if(sameOwner&&draft.paymentVersion===data.Version){this.form=paymentForm(this.form,paymentValues({...this.form,...draft.form}));this.restorePaymentEntry(draft);this.paymentPending=draft.paymentPending||null}
          else if(sameOwner||(!draft.paymentOwner&&String((getUser()||{}).Id||'')===String(this.task.ShouhouRYID||'')))this.paymentLocalDraft=draft
        }
      }catch(error){if(sequence===this.paymentReadSequence&&!this.paymentDisposed)this.paymentError=error.message||'服务器进度读取失败'}
    },
    async restorePaymentLocalDraft(){
      if(!this.paymentLocalDraft||!this.paymentReady||this.savingPayment||this.submitting)return
      const answer=await new Promise(resolve=>uni.showModal({title:'恢复本机填写内容',content:'该草稿可能早于服务器最新进度。恢复后请核对内容，再决定是否临时保存。',confirmText:'恢复并核对',success:resolve,fail:()=>resolve({confirm:false})}))
      if(!answer.confirm||this.paymentDisposed)return
      this.form=paymentForm(this.form,paymentValues({...this.form,...this.paymentLocalDraft.form}));this.restorePaymentEntry(this.paymentLocalDraft);this.paymentPending=this.paymentLocalDraft.paymentPending||null;this.paymentLocalDraft=null
    },
    async reloadPaymentProgress(){
      if(this.savingPayment||this.submitting||this.loading)return
      if(this.paymentReady)this.saveDraft(false)
      const answer=await new Promise(resolve=>uni.showModal({title:'读取服务器最新进度',content:'当前页面将恢复为服务器内容，本机未同步内容可在草稿提示中核对。',confirmText:'刷新',success:resolve,fail:()=>resolve({confirm:false})}))
      if(answer.confirm&&!this.paymentDisposed)await this.loadData()
    },
    paymentMediaBusy(){return Object.values(this.paymentUploadStates).some(state=>Number(state.pendingCount)>0||Number(state.failedCount)>0)},
    async savePaymentProgress(){
      if(this.loading||this.submitting||this.savingPayment||!this.taskId)return false
      if(!this.paymentReady||!this.paymentEditable||this.paymentError){uni.showToast({title:this.paymentError||'当前任务不能临时保存，请刷新',icon:'none'});return false}
      if(this.paymentMediaBusy()){uni.showToast({title:'请等待附件处理完成并重试失败项',icon:'none'});return false}
      if(this.paymentCorrectionId&&!this.paymentFollowupText.trim()){uni.showToast({title:'请填写更正内容',icon:'none'});return false}
      this.savingPayment=true;uni.showLoading({title:'正在临时保存',mask:true})
      const editing=paymentValues(this.form),entry={Text:this.paymentFollowupText.trim(),CorrectsId:this.paymentCorrectionId},taskId=this.taskId
      let feedback
      delete editing.Jieguo
      try{
        // 请求超时后保留原编号；先核实上一请求，再允许用新编号保存新的修改。
        if(this.paymentPending){
          const pendingEntry=this.paymentPending.Followup
          const previous=await this.paymentCall(this.paymentPending)
          if(this.paymentDisposed||taskId!==this.taskId)return false
          this.applyPaymentProgress(previous,false);this.paymentPending=null
          const sameEntry=pendingEntry&&JSON.stringify(entry)===JSON.stringify(pendingEntry)
          if(sameEntry){entry.Text='';entry.CorrectsId='';this.paymentFollowupText='';this.paymentCorrectionId=''}
        }
        this.paymentPending={Action:'Save',ExpectedVersion:this.paymentVersion,RequestId:paymentRequestId(),Values:editing,Followup:entry}
        const data=await this.paymentCall(this.paymentPending)
        if(this.paymentDisposed||taskId!==this.taskId)return false
        this.paymentPending=null
        this.applyPaymentProgress(data)
        this.paymentFollowupText='';this.paymentCorrectionId=''
        let cleared=true;try{removeTaskDraft(`finish:${this.taskId}`)}catch(error){cleared=false}
        this.paymentLocalDraft=null;this.draftRestored=false;this.draftSavedAt=0;invalidateTask(this.taskId)
        feedback={title:cleared?'临时保存成功':'已保存，本机草稿清理失败',icon:cleared?'success':'none'}
        return true
      }catch(error){
        if(this.paymentDisposed||taskId!==this.taskId)return false
        if(error.reason){this.paymentPending=null;if(['Conflict','StateChanged','Unauthorized'].includes(error.reason))this.paymentError=error.message}
        const local=this.saveDraft(false)
        feedback={title:local===false?'服务器保存失败，本机草稿也未保存，请勿退出':error.message||'服务器保存失败，已保留本机草稿',icon:'none'}
        return false
      }finally{
        uni.hideLoading()
        this.savingPayment=false
        if(feedback&&!this.paymentDisposed&&taskId===this.taskId)uni.showToast(feedback)
      }
    },
    initializeAfterLogin(){return initializeAuthenticatedPage(this,requireLogin,this.loadData)},
    async loadData(){
      if(!this.taskId){uni.showToast({title:'缺少任务编号',icon:'none'});this.loading=false;return}
      this.loading=true;this.serverForm=null;this.followupPlanReady=false;this.followupPlanRequest++;this.paymentReady=false
      try{
        const taskResult=await loadTask(this.taskId,true)
        this.task=taskResult.task
        this.taskNo=this.taskNo||this.task.no
        this.customer=this.customer||this.task.customer
        // 先按当前任务真实类型决定加载内容，避免回访/收款仍请求隐藏的设备子表。
        this.taskType=this.task.type||this.task.Leixing||this.taskType
        await Promise.all([this.prepareTaskFileContexts(),this.loadDevices(true),this.isFollowUpTask?this.loadFollowTypeOptions():Promise.resolve()])
        this.form.amount=this.task.ShouhouFY||''
        // 服务人员可以先登记日期，商家验收回显同一到账字段后再确认。
        this.form.expectedPaymentDate=String(this.task.YujiSKSJ||'').slice(0,10)
        this.form.invoiceDate=String(this.task.KaipiaoSJ||'').slice(0,10)
        this.form.paymentReceivedDate=String(this.task.ShoukuanDZSJ||'').slice(0,10)
        this.form.result=this.task.result||''
        this.form.photos=this.task.JieguoTP||'[]'
        this.form.videos=this.task.ShipinSC||'[]'
        this.form.followType=this.task.GenjinFS||''
        // 使用本地业务时间初始化，草稿随后覆盖；不自动选择跟进方式。
        const now=new Date(),pad=value=>String(value).padStart(2,'0')
        const saved=this.task.GenjinSJ||`${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`
        this.form.followDate=saved.slice(0,10);this.form.followTime=saved.slice(11,16)
        this.form.nextDate=String(this.task.XiaciGJRQ||'').slice(0,10);this.form.nextTime=String(this.task.XiaciGJRQ||'').slice(11,16)
        this.serverForm={...this.form}
        this.draftRestored=false;this.draftSavedAt=0;this.draftSource='';this.draftMediaUrls={}
        const draft=readTaskDraft(`finish:${this.taskId}`)
        if(this.isPaymentTask){await this.loadPaymentProgress(draft)}
        else if(draft&&draft.savedAt){
          const store=draft.mediaPreviews&&this.draftMediaStore()
          if(!draft.mediaPreviews||store&&draft.mediaPreviews.owner===store.owner){
            this.form={...this.form,...(draft.form||{})}
            if(store)this.draftMediaUrls=await store.urls(draft.mediaPreviews)
            this.draftRestored=true;this.draftSavedAt=draft.savedAt;this.draftSource='restored'
          }
        }
        // 先恢复草稿，再以服务器的订单计划覆盖自动字段；其余服务内容照常保留。
        if(this.isFollowUpTask)await this.loadFollowupPlan()
      }catch(error){uni.showToast({title:error.message||'任务加载失败',icon:'none'})}finally{this.loading=false}
    },
    async loadFollowupPlan(){
      if(!this.isFollowUpTask||!this.taskId||this.followupPlanDisposed)return
      const request=++this.followupPlanRequest,taskId=this.taskId
      this.followupPlanLoading=true;this.followupPlanReady=false;this.followupPlanError=''
      try{
        const result=await post('/apiengine/shouhoudd_next_return_visit',{Id:taskId},true)
        if(request!==this.followupPlanRequest||taskId!==this.taskId||this.followupPlanDisposed)return
        const plan=result&&result.Data
        if(!result||Number(result.Code)!==1||!plan||!['auto','manual'].includes(plan.Mode)||!plan.PlanToken)throw new Error(result&&result.Msg||'回访计划读取失败')
        this.followupPlan=plan
        if(plan.Mode==='auto'){this.form.nextDate=String(plan.NextTime||'').slice(0,10);this.form.nextTime=String(plan.NextTime||'').slice(11,16)}
        this.followupPlanReady=true
      }catch(error){if(request===this.followupPlanRequest&&!this.followupPlanDisposed)this.followupPlanError=error.message||'回访计划读取失败'}finally{if(request===this.followupPlanRequest&&!this.followupPlanDisposed)this.followupPlanLoading=false}
    },
    async loadFollowTypeOptions(){
      if(this.followTypeLoading)return
      this.followTypeLoading=true;this.followTypeError=''
      try{
        const result=await post('/apiengine/platform-sys-base-data?Action=GetSysBaseData',{ParentKey:'GenjinFS'},true)
        if(!result||Number(result.Code)!==1||!Array.isArray(result.Data))throw new Error(result&&result.Msg||'跟进方式读取失败')
        this.followTypeOptions=result.Data.map((item)=>({Key:String(item.Key??''),Value:String(item.Value??'').trim()})).filter((item)=>item.Key&&item.Value)
        if(!this.followTypeOptions.length)throw new Error('未配置跟进方式')
      }catch(error){this.followTypeOptions=[];this.followTypeError=error.message||'跟进方式读取失败'}finally{this.followTypeLoading=false}
    },
    selectFollowType(value){const option=this.followTypeOptions.find(item=>item.Value===String(value));if(option)this.form.followType=option.Value},
    async prepareTaskFileContexts(){
      this.fileContexts={}
      this.fileContextError=''
      try{
        const menu=await findMenu(['售后任务','售后订单'],TASK_TABLE)
        if(!menu||!menu.Id)throw new Error('当前账号没有售后任务菜单权限')
        const toContexts=(definition)=>{
          const contexts={}
          TASK_FILE_FIELDS.forEach((name)=>{
            const field=(definition.fields||[]).find((item)=>String(item.Name||'').toLowerCase()===name.toLowerCase())
            if(field&&field.Id)contexts[name]={formEngineKey:TASK_TABLE,formDataId:this.taskId,fieldId:field.Id,sysMenuId:menu.Id}
          })
          return contexts
        }
        let contexts=toContexts(await loadNativeFormDefinition(TASK_TABLE,false,{menuId:menu.Id}))
        if(TASK_FILE_FIELDS.some((name)=>!contexts[name])){
          // 元数据可能仍是旧缓存；重取一次，但单个字段缺失不得连带隐藏另一字段的历史私有附件。
          try{contexts=toContexts(await loadNativeFormDefinition(TASK_TABLE,true,{menuId:menu.Id}))}catch(error){}
        }
        this.fileContexts=contexts
        const missing=TASK_FILE_FIELDS.filter((name)=>!contexts[name])
        if(missing.length){
          const labels=missing.map((name)=>name==='JieguoTP'?'照片':'视频').join('、')
          this.fileContextError=`${labels}附件元数据不可用，对应私有附件暂不能预览或上传`
        }
      }catch(error){
        this.fileContextError=(error&&error.message)||'私有服务附件授权上下文不可用，已隐藏历史附件'
      }
    },
    taskFileContext(fieldName){
      const context=this.fileContexts[fieldName]
      if(!context)return EMPTY_PRIVATE_FILE_CONTEXT
      const runtimeUrls=this.draftMediaUrls[fieldName==='JieguoTP'?'photos':'videos']
      return runtimeUrls?{...context,runtimeUrls}:context
    },
    async loadDevices(refresh=false){if(!this.requiresDeviceTasks){this.devices=[];return}try{this.devices=await loadTaskDevices(this.taskId,refresh)}catch(error){this.devices=[]}},
    openDevice(device){uni.navigateTo({url:`/pages/task/device?id=${encodeURIComponent(device.Id)}&taskId=${encodeURIComponent(this.taskId)}&taskType=${encodeURIComponent(this.taskType)}`})},
    openPaymentOrder({orderId,menuId}={}){
      if(this.openingOrder||this.loading||this.savingPayment||this.submitting||!this.isPaymentTask||!menuId||!orderId||String(orderId)!==String(this.task.DingdanID||''))return
      // navigateTo 保留本页实例，查看订单不是离页提交；缓存不可用不能阻断已授权的只读入口。
      // 仅有待保存内容时尽力持久化，失败如实提示；不自动新增一条服务器跟进冒充用户临时保存。
      if(this.paymentHasChanges||this.paymentPending){
        let saved=false;try{saved=this.saveDraft(false)!==false}catch(error){}
        if(!saved)uni.showToast({title:'本机暂存失败，返回后请及时保存',icon:'none',duration:2500})
      }
      this.openingOrder=true
      uni.navigateTo({url:`/pages/business/detail?key=orders&id=${encodeURIComponent(orderId)}&menuId=${encodeURIComponent(menuId)}`,fail:()=>{this.openingOrder=false;uni.showToast({title:'订单详情打开失败，请重试',icon:'none'})}})
    },
    // 服务填写页的“完整信息”只是查阅入口；编辑须由表单页独立核对后台 Edit 权限。
    openFullForm(){openForm({table:'Diy_ShouhouDD',rowId:this.taskId,mode:'View',title:'完整售后任务',menuAliases:['售后任务','售后订单']})},
    openWatermarkCamera(){
      if(this.mediaReadonly)return
      if(!this.fileContexts.JieguoTP){uni.showToast({title:'照片附件授权暂不可用',icon:'none'});return}
      if(this.paymentMediaBusy()){uni.showToast({title:'请等待附件处理完成并重试失败项',icon:'none'});return}
      if(Number(this.paymentUploadStates.photos?.totalCount)>=9){uni.showToast({title:'最多添加 9 张照片',icon:'none'});return}
      const query=`customer=${encodeURIComponent(this.customer)}&address=${encodeURIComponent(this.task.address||'服务现场')}`
      uni.navigateTo({
        url:`/pages/native/watermark-camera?${query}`,
        success:({eventChannel})=>eventChannel?.on('watermarkCaptured',({path}={})=>{
          if(!path||this.paymentDisposed||this.mediaReadonly)return
          const uploader=this.$refs?.photoUploader
          if(uploader?.uploadFiles)return uploader.uploadFiles([{tempFilePath:path}])
          else uni.showToast({title:'照片上传组件暂不可用，请重试',icon:'none'})
        })
      })
    },
    draftMediaStore(){
      if(typeof wx==='undefined')return null
      const userId=getUser()?.Id
      const { apiBase, osClient }=V8.config||{}
      if(!userId||!apiBase||!osClient)return null
      const owner=JSON.stringify([apiBase,osClient,this.task.TenantId||'',String(userId)])
      return taskDraftMediaStore(owner,this.taskId)
    },
    async saveMediaDraft(showToast=true){
      if(this.loading||!this.taskId||!this.serverForm||this.savingDraft||(this.submitting&&showToast))return false
      if(this.paymentMediaBusy()){
        if(showToast)uni.showToast({title:'请等待附件处理完成并重试失败项',icon:'none'})
        return false
      }
      this.savingDraft=true
      if(showToast)uni.showLoading({title:'正在保存草稿',mask:true})
      const taskId=this.taskId
      let staged
      let errorMessage=''
      try{
        const store=this.draftMediaStore()
        if(store){
          const previous=readTaskDraft(`finish:${taskId}`)?.mediaPreviews
          const attachmentPaths={
            photos:V8.normalizeUploadValue(this.form.photos),
            videos:V8.normalizeUploadValue(this.form.videos)
          }
          staged=await store.stage(previous,attachmentPaths,{
            photos:this.$refs?.photoUploader?.draftPreviewSources?.()||[],
            videos:this.$refs?.videoUploader?.draftPreviewSources?.()||[]
          })
          if(this.paymentDisposed||taskId!==this.taskId||store.owner!==this.draftMediaStore()?.owner){staged.rollback();return false}
        }
        if(!this.saveDraft(false,staged?.manifest))throw new Error('草稿保存失败，请重试后再退出')
        staged?.commit()
      }catch(error){
        staged?.rollback()
        errorMessage=error.message||'草稿保存失败，请重试后再退出'
      }finally{
        this.savingDraft=false
        if(showToast&&!this.paymentDisposed)uni.hideLoading()
      }
      if(showToast&&!this.paymentDisposed){
        uni.showToast(errorMessage?{title:errorMessage,icon:'none'}:{title:'草稿已保存',icon:'success'})
      }
      return !errorMessage
    },
    saveDraft(showToast=true,mediaPreviews){
      if(!this.taskId||this.loading||!this.serverForm||(this.submitting&&showToast!==false))return false
      try{
        const draft=writeTaskDraft(`finish:${this.taskId}`,{form:{...this.form},...(mediaPreviews?{mediaPreviews}:{}),...(this.isPaymentTask?{paymentVersion:this.paymentVersion,paymentOwner:this.paymentDraftOwner(),paymentPending:this.paymentPending,paymentFollowupText:this.paymentFollowupText,paymentCorrectionId:this.paymentCorrectionId}: {})})
        this.draftRestored=true;this.draftSavedAt=draft&&draft.savedAt||Date.now();this.draftSource='saved'
        if(showToast)uni.showToast({title:'草稿已保存',icon:'success'})
        return true
      }catch(error){if(showToast)uni.showToast({title:'草稿保存失败，请勿退出后重试',icon:'none'});return false}
    },
    removeDraftWithMedia(){
      const manifest=readTaskDraft(`finish:${this.taskId}`)?.mediaPreviews
      removeTaskDraft(`finish:${this.taskId}`)
      if(manifest)this.draftMediaStore()?.discard(manifest)
      this.draftMediaUrls={}
    },
    discardDraft(){
      if(this.loading||this.submitting||this.savingPayment||this.savingDraft||!this.taskId||!this.serverForm)return
      if(this.isPaymentTask&&(!this.paymentReady||this.paymentError))return
      if(this.isPaymentTask&&this.paymentPending){uni.showToast({title:'上次保存结果未确认，请重试或刷新',icon:'none'});return}
      try{this.removeDraftWithMedia()}catch(error){uni.showToast({title:'草稿删除失败，请重试',icon:'none'});return}
      this.form={...this.serverForm}
      if(this.isPaymentTask){this.paymentLocalDraft=null;this.paymentPending=null}
      if(this.automaticNextFollowup){this.form.nextDate=String(this.followupPlan.NextTime||'').slice(0,10);this.form.nextTime=String(this.followupPlan.NextTime||'').slice(11,16)}
      this.draftRestored=false;this.draftSavedAt=0;this.draftSource=''
      uni.showToast({title:'已放弃草稿',icon:'none'})
    },
    async submit(){
      if(this.submitting||this.loading||this.savingPayment||this.savingDraft)return
      if(this.paymentMediaBusy()){uni.showToast({title:'请等待附件处理完成并重试失败项',icon:'none'});return}
      if(this.isPaymentTask){
        if(!this.paymentReady||!this.paymentEditable||this.paymentError){uni.showToast({title:this.paymentError||'请先读取服务器最新收款进度',icon:'none'});return}
        this.submitting=true
        let answer
        // 小程序原生确认按钮最多四个字符；弹窗调用失败必须反馈，不能等同于用户取消。
        try{answer=await new Promise((resolve,reject)=>uni.showModal({title:'完成收款任务',content:'确认结束本次收款任务并提交验收吗？后续将按现有验收流程处理。',confirmText:'确认提交',success:resolve,fail:reject}))}
        catch(error){if(!this.paymentDisposed)uni.showToast({title:'提交确认未打开，请重试',icon:'none'});return}
        finally{this.submitting=false}
        if(!answer.confirm||this.paymentDisposed)return
        // 完成前先将本次跟进按相同幂等协议保存，避免未点临时保存就提交时丢失最后一条记录。
        if((this.paymentHasChanges||this.paymentPending)&&!(await this.savePaymentProgress()))return
      }
      if(this.isFollowUpTask&&(!this.followupPlanReady||this.followupPlanLoading)){uni.showToast({title:this.followupPlanError?'请重试读取下期回访计划':'正在读取下期回访计划',icon:'none'});return}
      if(this.requiresDeviceTasks){
        await this.loadDevices(true)
        if(this.submitting||this.savingDraft)return
        if(this.paymentMediaBusy()){uni.showToast({title:'请等待附件处理完成并重试失败项',icon:'none'});return}
        if(!this.devicesCompleted){uni.showModal({title:'设备任务未完成',content:`还有 ${this.devices.length-this.completedDeviceCount} 台设备未完成，请先逐台处理。`,showCancel:false});return}
      }
      if(this.isFollowUpTask&&this.form.followType&&!this.selectedFollowType){uni.showToast({title:'请重新选择有效的跟进方式',icon:'none'});return}
      if(this.isFollowUpTask){
        const message=(this.form.followDate||this.form.followTime)&&(!this.form.followDate||!this.form.followTime)?'请完整填写跟进时间':(this.form.nextDate||this.form.nextTime)&&(!this.form.nextDate||!this.form.nextTime)?'请完整填写下次跟进时间':''
        if(message){uni.showToast({title:message,icon:'none'});return}
        if(!this.automaticNextFollowup&&this.form.nextDate&&this.form.followDate&&`${this.form.nextDate} ${this.form.nextTime}`<`${this.form.followDate} ${this.form.followTime}`){uni.showToast({title:'下次跟进时间不能早于跟进时间',icon:'none'});return}
      }
      const values={Jieguo:String(this.form.result||'').trim(),JieguoTP:this.form.photos||'[]',ShipinSC:this.form.videos||'[]'}
      // 隐藏字段不参与提交，防止旧草稿把非收款任务的应收金额或原跟进方式覆盖为空。
      if(this.isPaymentTask){
        values.ShouhouFY=String(this.form.amount||'0');values.PaymentProgressVersion=this.paymentVersion
        this.paymentDateFields.forEach(item=>{values[item.name]=this.form[item.model]||''})
      }
      if(this.isFollowUpTask){values.GenjinFS=this.selectedFollowType?this.selectedFollowType.Value:'';values.GenjinFSZ=this.selectedFollowType?this.selectedFollowType.Key:null;values.GenjinSJ=this.form.followDate?`${this.form.followDate} ${this.form.followTime}:00`:'';values.XiaciGJRQ=this.automaticNextFollowup?this.followupPlan.NextTime||'':this.form.nextDate?`${this.form.nextDate} ${this.form.nextTime}:00`:'';values.FollowupPlanToken=this.followupPlan.PlanToken}
      this.submitting=true;uni.showLoading({title:'正在提交',mask:true})
      try{
        await runTaskAction('finish',this.task,values)
        if(this.isPaymentTask)this.paymentEditable=false
        // 服务已提交后，本地清理失败不能再走“提交失败并存草稿”的分支。
        let cleared=true
        try{this.removeDraftWithMedia()}catch(error){cleared=false}
        this.draftRestored=false;this.draftSavedAt=0;this.draftSource=''
        const channel=this.getOpenerEventChannel&&this.getOpenerEventChannel()
        if(channel&&channel.emit)channel.emit('taskFinished',{taskId:this.taskId})
        uni.showToast({title:cleared?'服务已提交验收':'已提交，草稿清理失败',icon:cleared?'success':'none'})
        setTimeout(()=>this.goBack(),700)
      }catch(error){if(this.isPaymentTask&&/收款进度.*修改|版本校验/.test(error.message||''))this.paymentError=error.message;const saved=this.isPaymentTask?this.saveDraft(false):await this.saveMediaDraft(false);if(this.isFollowUpTask)await this.loadFollowupPlan();uni.showToast({title:saved===false?'提交失败，草稿未保存，请勿退出':error.message||error.Msg||'提交失败，草稿已保留',icon:'none'})}finally{uni.hideLoading();this.submitting=false}
    },
    goBack(){if(!this.savingDraft)uni.navigateBack()}
  }
}
</script>

<style scoped>
/* 收款页增加暂存操作后保持单行，并为固定底栏预留同等高度，避免窄屏末尾内容被遮挡。 */
.bottom-bar.bottom-bar--payment{grid-template-columns:minmax(0,1fr) minmax(0,1fr) minmax(0,1.3fr)}
.bottom-bar--payment .bottom-button{display:flex;align-items:center;justify-content:center;min-width:0;height:44px;padding:0 8rpx;box-sizing:border-box;font-size:24rpx;line-height:1;white-space:nowrap}
.bottom-button--save{border:1px solid var(--mci-border-strong,#c7dfe8);color:var(--mci-text-link,#087da8);background:var(--mci-bg-muted,#eaf5f8)}
.feedback-scroll.feedback-scroll--payment{height:calc(100vh - var(--mci-safe-top) - 92rpx - 44px - 30rpx - var(--mci-safe-bottom))}
.payment-timeline{padding-top:12rpx}.payment-timeline-item{position:relative;margin-left:7rpx;padding:10rpx 0 24rpx 24rpx;border-left:1px solid var(--mci-border-strong,#dce5e9)}.payment-timeline-item:before{content:'';position:absolute;left:-5rpx;top:24rpx;width:8rpx;height:8rpx;border-radius:50%;background:var(--mci-text-link,#087da8)}.payment-timeline-meta{display:flex;align-items:center;justify-content:space-between;gap:8rpx;color:var(--mci-text-secondary,#607983);font-size:21rpx;line-height:1.6}.payment-timeline-content{display:block;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--mci-text-primary,#294b57);font-size:24rpx;line-height:1.7}.payment-timeline-kind,.payment-process-hint{display:block;color:var(--mci-text-secondary,#607983);font-size:21rpx;line-height:1.65;padding:6rpx 0}.payment-timeline-original{margin-top:10rpx;padding:12rpx;background:var(--mci-bg-muted,#f8fafb);color:var(--mci-text-secondary,#607983);font-size:21rpx;line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere}.payment-process-action{display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;min-height:44px;padding:0 10rpx;color:var(--mci-text-link,#087da8);font-size:22rpx}.payment-entry-heading{display:flex;align-items:center;justify-content:space-between;min-height:70rpx;color:var(--mci-text-primary,#294b57);font-size:24rpx;font-weight:600}.payment-history-more{display:flex;align-items:center;justify-content:center;min-height:44px;color:var(--mci-text-link,#087da8);font-size:23rpx}.payment-process-error,.payment-process-recovery{display:flex;align-items:center;justify-content:space-between;gap:12rpx;color:var(--mci-color-danger,#c43a32);font-size:22rpx;line-height:1.6}.payment-process-recovery{color:var(--mci-text-secondary,#607983)}
.next-followup-value{min-height:72rpx;display:flex;align-items:center;padding:10rpx 20rpx;border:1px solid var(--mci-border,#e2ebef);border-radius:12rpx;background:#f8fbfc;color:var(--mci-text-primary,#294b57);font-size:25rpx;box-sizing:border-box}.next-followup-note{display:block;padding:12rpx 0 0;color:var(--mci-text-secondary,#70858d);font-size:21rpx;line-height:1.6}
.payment-date-row{padding:16rpx 0;border-bottom:1px solid var(--mci-border,#edf2f4)}.payment-date-label{margin-bottom:12rpx;color:var(--mci-text-primary,#294b57);font-size:24rpx;font-weight:600}.payment-process-label{display:block;padding-top:22rpx;color:var(--mci-color-danger,#e8294a);font-size:30rpx;font-weight:700}
.follow-type-row{padding:20rpx 0}.follow-type-label{display:block;margin-bottom:14rpx;color:#607983;font-size:23rpx}.follow-type-empty{color:#8a9ba2;font-size:22rpx}.follow-type-error{padding:0 0 18rpx;color:#b66a25;font-size:21rpx;line-height:1.5}
.feedback-page{height:100vh;overflow:hidden}.draft-action{min-width:74rpx;height:58rpx;display:flex;align-items:center;justify-content:center;border-radius:6px;color:#087da8;font-size:21rpx;font-weight:650;transition:background .16s ease}.draft-action--pressed{background:#edf7fa}.feedback-scroll{height:calc(100vh - var(--mci-safe-top) - 92rpx - 112rpx - var(--mci-safe-bottom))}.draft-tip{min-height:72rpx;display:flex;align-items:center;justify-content:space-between;padding:9rpx 23rpx;color:#76591d;background:#fff8e7;box-sizing:border-box}.draft-tip>view:first-child text{display:block}.draft-tip>view:first-child text:first-child{font-size:22rpx;font-weight:650}.draft-tip>view:first-child text:last-child{margin-top:3rpx;font-size:18rpx;opacity:.72}.draft-tip>view:last-child{padding:12rpx;color:#a25920;font-size:20rpx}.summary-band{display:grid;grid-template-columns:68rpx minmax(0,1fr) auto;gap:15rpx;align-items:center;padding:25rpx 24rpx;color:#fff;background:#063b5c}.summary-band image{width:58rpx;height:58rpx;padding:7rpx;border-radius:8px;background:#fff;box-sizing:border-box}.summary-band>view{min-width:0}.summary-band>view text{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.summary-band>view text:first-child{font-size:29rpx;font-weight:750}.summary-band>view text:last-child{margin-top:5rpx;color:rgba(255,255,255,.66);font-size:20rpx}.summary-band>text{padding:7rpx 11rpx;border-radius:6px;background:rgba(255,255,255,.15);font-size:20rpx}.section-band{margin-top:14rpx;padding:0 24rpx;background:#fff}.section-heading{min-height:82rpx;display:flex;align-items:center;border-bottom:1px solid #edf2f4;color:#244954;font-size:27rpx;font-weight:700}.section-heading>view{width:7rpx;height:28rpx;margin-right:13rpx;border-radius:3rpx;background:#e54625}.section-heading__hint{flex:1;color:#86989f;font-size:19rpx;font-weight:400;text-align:right}.section-heading__required{margin-left:8rpx;color:#d2463f;font-size:19rpx;font-weight:500}.device-row{min-height:96rpx;display:grid;grid-template-columns:48rpx minmax(0,1fr) auto 24rpx;gap:12rpx;align-items:center;border-bottom:1px solid #edf2f4;transition:background .16s ease}.device-row--pressed{background:#f0f7f9}.device-row image{width:42rpx;height:42rpx}.device-row>view{min-width:0}.device-row>view text{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.device-row>view text:first-child{color:#294b57;font-size:23rpx;font-weight:650}.device-row>view text:last-child{margin-top:5rpx;color:#899ba2;font-size:19rpx}.device-row>text:nth-child(3){padding:6rpx 9rpx;border-radius:5px;color:#b16a18;background:#fff1df;font-size:18rpx}.device-row>text:nth-child(3).complete{color:#147351;background:#e9f7f1}.device-row>text:last-child{color:#9babb1;font-size:30rpx}.device-empty{padding:25rpx 0;color:#81949c;font-size:22rpx;line-height:1.55}.amount-row{min-height:82rpx;display:grid;grid-template-columns:150rpx minmax(0,1fr);align-items:center;border-bottom:1px solid #edf2f4}.amount-row>text{color:#607983;font-size:23rpx}.amount-row>view{display:flex;align-items:center;justify-content:flex-end}.amount-row>view>text{color:#e54625;font-size:25rpx}.amount-row input{width:230rpx;height:70rpx;font-size:25rpx;text-align:right}.result-textarea{width:100%;height:220rpx;padding:19rpx 2rpx 4rpx;box-sizing:border-box;color:#294b57;font-size:24rpx;line-height:1.65}.word-count{padding-bottom:15rpx;color:#9aa9af;font-size:19rpx;text-align:right}.upload-block{padding:20rpx 0}.watermark-command{min-height:75rpx;display:grid;grid-template-columns:42rpx minmax(0,1fr) 24rpx;gap:12rpx;align-items:center;border-top:1px solid #edf2f4;color:#466570;font-size:22rpx;transition:background .16s ease}.watermark-command image{width:37rpx;height:37rpx}.watermark-command>text:last-child{color:#9babb1;font-size:30rpx}.watermark-command--pressed{background:#f1f7f9}.form-row{min-height:82rpx;display:grid;grid-template-columns:160rpx minmax(0,1fr);align-items:center}.form-row>text{color:#607983;font-size:23rpx}.form-row input{height:70rpx;color:#294b57;font-size:23rpx;text-align:right}.quality-note{display:flex;gap:12rpx;margin:18rpx 24rpx 0;padding:18rpx;color:#59747e;background:#eaf5f8;font-size:21rpx;line-height:1.6}.quality-note>view{flex:none;width:6rpx;border-radius:3rpx;background:#087da8}.safe-space{height:34rpx}.bottom-bar{position:fixed;right:0;bottom:0;left:0;z-index:30;display:grid;grid-template-columns:.8fr 1.2fr;gap:13rpx;padding:15rpx 21rpx calc(15rpx + var(--mci-safe-bottom));border-top:1px solid #e3ebee;background:rgba(255,255,255,.97)}.bottom-button{height:82rpx;border-radius:7px;font-size:25rpx;font-weight:700;line-height:82rpx;text-align:center;transition:transform .16s ease}.bottom-button--plain{color:#496671;background:#edf3f5}.bottom-button--primary{color:#fff;background:#e54625}.bottom-button.disabled{opacity:.58}.bottom-button--pressed{transform:scale(.98)}@media(prefers-reduced-motion:reduce){.device-row,.bottom-button,.watermark-command{transition:none}}
.private-media-notice{margin:14rpx 24rpx 0;padding:16rpx 18rpx;border:1rpx solid #f0d9b5;border-radius:6px;color:#8b6428;background:#fff9ec;font-size:20rpx;line-height:1.55}
.result-textarea--payment{margin-top:12rpx;padding:16rpx;border:1px solid var(--mci-border-strong,#dce5e9);border-radius:var(--mci-shape-input,6px);color:var(--mci-text-primary,#294b57);background:var(--mci-bg-muted,#f8fafb)}
.payment-history-actions{display:flex;gap:12rpx}.payment-history-actions .payment-history-more{flex:1;background:transparent;border:1px solid transparent}.payment-history-actions .payment-history-more--pressed{background:var(--mci-bg-muted,#f8fafb)}.payment-history-more:focus-visible{outline:2px solid var(--mci-text-link,#087da8);outline-offset:-2px}
</style>
