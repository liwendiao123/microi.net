<template>
  <!-- 微信端 hidden 会被 display:flex 覆盖；仅移除视图，保留组件会话与草稿。 -->
  <view v-if="visible" class="mci-device-schedule-mask">
    <view class="mci-device-schedule-backdrop" @touchmove.stop.prevent @tap="close"></view>
    <view class="mci-device-schedule" role="dialog" aria-modal="true" aria-label="每周定时开关机">
    <view class="mci-device-schedule__heading">
      <text class="mci-device-schedule__title">每周定时开关机</text>
      <button class="mci-device-schedule__close" :disabled="operation === 'send'" aria-label="关闭每周定时开关机" hover-class="mci-device-schedule__button--pressed" @tap.stop="close"><view class="mci-device-schedule__close-icon" aria-hidden="true"></view></button>
    </view>
    <scroll-view scroll-y class="mci-device-schedule__body" @touchmove.stop>
    <mci-skeleton v-if="state.loading" type="list" :rows="3" compact />
    <template v-else-if="state.info">
      <text class="mci-device-schedule__hint">按设备本地时间执行。未设置的日期全天关机。</text>
      <view class="mci-device-schedule__batch">
        <text class="mci-device-schedule__batch-label">工作日时段（周一至周五）</text>
        <view class="mci-device-schedule__batch-row">
          <picker class="mci-device-schedule__batch-on" mode="time" :value="workdayOn" :disabled="editingDisabled" @change="changeWorkdayTime('workdayOn', $event)"><view class="mci-device-schedule__input" aria-label="工作日开机时间">{{ workdayOn }}</view></picker>
          <text class="mci-device-schedule__range-separator">–</text>
          <picker class="mci-device-schedule__batch-off" mode="time" :value="workdayOff" :disabled="editingDisabled" @change="changeWorkdayTime('workdayOff', $event)"><view class="mci-device-schedule__input" aria-label="工作日关机时间">{{ workdayOff }}</view></picker>
          <button class="mci-device-schedule__preset" :disabled="editingDisabled" hover-class="mci-device-schedule__button--pressed" @tap="preset">填入</button>
          <button class="mci-device-schedule__reset" :disabled="editingDisabled" hover-class="mci-device-schedule__button--pressed" @tap="reset">重置</button>
        </view>
      </view>
      <view v-for="(day, index) in days" :key="day.Day" class="mci-device-schedule__day">
        <text class="mci-device-schedule__weekday">{{ weekdays[index] }}</text>
        <picker :value="day.Mode" :range="modes" :disabled="editingDisabled" @change="changeMode(index, $event)"><view class="mci-device-schedule__input">{{ modes[day.Mode] }}<text>⌄</text></view></picker>
        <view v-if="day.Mode === 1" class="mci-device-schedule__times">
          <picker mode="time" :value="day.On" :disabled="editingDisabled" @change="changeTime(index, 'On', $event)"><view class="mci-device-schedule__input"><text>开机</text>{{ day.On }}</view></picker>
          <picker mode="time" :value="day.Off" :disabled="editingDisabled" @change="changeTime(index, 'Off', $event)"><view class="mci-device-schedule__input"><text>关机</text>{{ day.Off }}</view></picker>
        </view>
      </view>
      <text class="mci-device-schedule__hint">{{ availability }}</text>
      <view v-if="state.current" class="mci-device-schedule__result">
        <text>{{ state.current.StateLabel }}</text><text v-if="state.commandId" selectable>计划编号：{{ state.commandId }}</text>
        <text v-if="state.current.ReceiptConfirmed && !state.current.PlanVerified">设备已回执，计划待回读核对。</text>
      </view>
      <view v-if="state.info.Connection?.Report" class="mci-device-schedule__report">
        <button @tap="showReport = !showReport">{{ showReport ? '收起设备上报计划' : '查看设备上报计划' }}</button>
        <view v-if="showReport"><text>{{ state.info.Connection.Report.ReceivedAt }}</text><text v-for="day in state.info.Connection.Report.Days" :key="day.Day">{{ weekdays[day.Day - 1] }}：{{ day.Mode === 1 ? `${day.On}–${day.Off}` : modes[day.Mode] }}</text></view>
      </view>
    </template>
    </scroll-view>
    <view class="mci-device-schedule__footer">
    <text v-if="submissionLocked && !state.busy && !state.loading" class="mci-device-schedule__lock-note">可继续编辑草稿。等待结束后会刷新原计划状态。</text>
    <view v-if="feedbackText" class="mci-device-schedule__feedback" :class="`mci-device-schedule__feedback--${feedbackTone}`" aria-live="polite"><text>{{ feedbackText }}</text><text v-if="notice && !state.busy" class="mci-device-schedule__feedback-detail" @tap="showNotice(notice)">详情</text></view>
    <view class="mci-device-schedule__actions">
      <button class="mci-device-schedule__query" :disabled="!allowed || state.busy || state.loading" hover-class="mci-device-schedule__button--pressed" @tap="queryStatus"><view class="mci-device-schedule__action-icon" :class="state.commandId ? 'mci-device-schedule__action-icon--query' : 'mci-device-schedule__action-icon--refresh'" aria-hidden="true"></view><text>{{ operation === 'query' ? '查询中…' : state.commandId ? '查询下发结果' : '刷新状态' }}</text></button>
      <button v-if="state.info" class="mci-device-schedule__send" :disabled="!canSend" hover-class="mci-device-schedule__button--pressed" @tap="send"><view class="mci-device-schedule__action-icon mci-device-schedule__action-icon--send" aria-hidden="true"></view><text>{{ operation === 'send' ? '下发中…' : '确认下发计划' }}</text></button>
    </view>
    </view>
    </view>
  </view>
</template>

<script>
import { V8 } from '@/utils/request.js'
import { applyWorkdaySchedule, createDeviceScheduleSession, emptySchedule, scheduleLocked, scheduleWeekdays } from '../device-iot-schedule.mjs'

export default {
  name: 'XjyDeviceIoTSchedule',
  props: { parentId: { type: String, required: true }, allowed: { type: Boolean, default: false }, visible: { type: Boolean, default: true } },
  emits: ['close', 'refresh'],
  data() { return { state: {}, session: null, days: emptySchedule(), weekdays: scheduleWeekdays, modes: ['全天关机', '定时开关', '全天开机'], showReport: false, workdayOn: '08:00', workdayOff: '18:00', notice: null, operation: '', refreshTimer: null } },
  computed: {
    // 待确认只阻止再次下发，不锁住本地草稿、时间选择和重置。
    editingDisabled() { return Boolean(!this.allowed || this.state.busy || this.state.loading) },
    submissionLocked() { return scheduleLocked(this.state) },
    pendingSeconds() { return this.allowed && this.visible && this.submissionLocked && !this.editingDisabled ? Number(this.state.current?.WaitSeconds || 0) : 0 },
    canSend() { return !this.editingDisabled && !this.submissionLocked && this.state.info?.Capability?.CanSend && this.state.info?.Connection?.Online },
    availability() { return !this.state.info?.Capability?.CanSend ? this.state.info?.Capability?.Message : !this.state.info?.Connection?.Online ? '设备离线，请恢复在线后下发。' : '下发会覆盖当前整周计划，请核对七天设置。' },
    feedbackText() { return this.state.busy ? (this.operation === 'query' ? '正在查询设备结果…' : '正在下发，请等待设备确认…') : this.state.loading ? '正在读取计划…' : this.notice?.title || this.state.error || '' },
    feedbackTone() { return this.state.busy || this.state.loading ? 'pending' : this.notice?.tone || (this.state.error ? 'error' : 'info') }
  },
  watch: {
    parentId() { this.start() },
    allowed(value) { if (!value) this.session?.dispose(); else this.start() },
    visible(value) { if (value) this.refreshStatus() },
    pendingSeconds(seconds) {
      clearTimeout(this.refreshTimer)
      if (seconds > 0) this.refreshTimer = setTimeout(() => this.refreshStatus(), Math.min(seconds, 30) * 1000 + 250)
    }
  },
  mounted() { this.start() },
  beforeUnmount() { clearTimeout(this.refreshTimer); this.session?.dispose() },
  methods: {
    async start() {
      this.session?.dispose()
      this.state = {}; this.days = emptySchedule(); this.notice = null; this.operation = ''; this.workdayOn = '08:00'; this.workdayOff = '18:00'
      if (!this.allowed) return
      let lastDays
      this.session = createDeviceScheduleSession({ parentId: this.parentId, canOperate: () => this.allowed,
        call: (key, params) => V8.ApiEngine.Run(key, params),
        // 状态查询与确认取消不覆盖用户正在编辑的时段，只接纳实际加载或保存后的计划数组。
        changed: state => { this.state = state; if (state.days !== lastDays) { lastDays = state.days; this.days = state.days.map(day => ({ ...day })) } } })
      const session = this.session
      await session.load()
      if (this.session !== session || !session.state.active) return
      const firstWorkday = this.days.find(day => day.Day <= 5 && day.Mode === 1)
      if (firstWorkday) { this.workdayOn = firstWorkday.On; this.workdayOff = firstWorkday.Off }
      if (this.state.commandId) await this.refreshStatus()
    },
    // 关闭只隐藏弹窗，保留草稿与未知结果编号；离页仍由父页销毁会话阻断迟到下发。
    close() { if (this.operation !== 'send') this.$emit('close') },
    async refreshStatus() {
      if (!this.allowed || !this.visible || this.state.busy || this.state.loading || !this.session) return
      const session = this.session
      const preserveEdits = JSON.stringify(this.days) !== JSON.stringify(this.state.days)
      await session.refresh({ preserveEdits })
      if (!preserveEdits && this.session === session) {
        const workday = this.days.find(day => day.Day <= 5 && day.Mode === 1)
        if (workday) { this.workdayOn = workday.On; this.workdayOff = workday.Off }
      }
      if (this.session === session && session.state.active) this.$emit('refresh')
    },
    showNotice(notice) { uni.showModal({ title: notice.title, content: notice.message, showCancel: false, confirmText: '知道了' }) },
    markEdited(title = '已修改，待下发') { this.notice = { tone: 'info', title, message: '当前修改只保存在编辑区，确认下发后才会更新设备计划。' } },
    changeWorkdayTime(key, event) { if (!this.editingDisabled && ['workdayOn', 'workdayOff'].includes(key)) this[key] = event.detail.value },
    preset() {
      if (this.editingDisabled) return
      try { this.days = applyWorkdaySchedule(this.days, this.workdayOn, this.workdayOff); this.markEdited('已填入工作日，待下发') }
      catch (error) { this.showNotice({ title: '时间段不正确', message: error.message }) }
    },
    // 重置仅清空可撤销的编辑草稿，保留设备端计划与原编号，仍需明确确认才下发。
    reset() { if (!this.editingDisabled) { this.days = emptySchedule(); this.markEdited('已清空七天配置，待下发') } },
    changeMode(index, event) {
      if (this.editingDisabled) return
      const mode = Number(event.detail.value), day = this.days[index]
      this.days[index] = { ...day, Mode: mode, On: mode === 1 ? '08:00' : '00:00', Off: mode === 1 ? '18:00' : '00:00' }
      this.markEdited()
    },
    changeTime(index, key, event) { if (!this.editingDisabled) { this.days[index][key] = event.detail.value; this.markEdited() } },
    async queryStatus() {
      if (!this.allowed || this.state.busy || this.state.loading || !this.session) return
      const session = this.session
      this.operation = 'query'; this.notice = null
      try {
        const result = await session.refresh({ preserveEdits: JSON.stringify(this.days) !== JSON.stringify(this.state.days) })
        if (this.session === session && session.state.active) this.$emit('refresh')
        if (this.session === session && session.state.active && this.visible && result) { this.notice = result; this.showNotice(result) }
      } finally { if (this.session === session) this.operation = '' }
    },
    async send() {
      if (!this.canSend) return
      const session = this.session
      this.operation = 'send'; this.notice = null
      try {
      const result = await session.send(this.days, days => new Promise(resolve => uni.showModal({ title: '确认修改每周计划',
        content: days.map(day => `${this.weekdays[day.Day - 1]}：${day.Mode === 1 ? `${day.On}–${day.Off}` : this.modes[day.Mode]}`).join('\n') + '\n将覆盖设备整周计划。',
        confirmText: '确认下发', success: result => resolve(result.confirm), fail: () => resolve(false) })))
      // 取消不报成功，离页/换设备后的迟到结果不能弹到新页面；完整结果弹出并固定留在操作区。
      if (this.session === session && session.state.active && this.visible && result) {
        this.notice = result
        this.showNotice(result)
        this.$emit('refresh')
      }
      } finally { if (this.session === session) this.operation = '' }
    }
  }
}
</script>

<style scoped>
.mci-device-schedule-mask { position: fixed; inset: 0; z-index: 1200; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: calc(24px + var(--mci-header-height, var(--mci-safe-top, 0px))) 18px calc(24px + var(--mci-safe-bottom, 0px)); box-sizing: border-box; }
.mci-device-schedule-backdrop { position: absolute; inset: 0; z-index: 0; background: rgba(13, 31, 42, .46); }
.mci-device-schedule-mask > .mci-device-schedule { z-index: 1; }
.mci-device-schedule { position: relative; display: flex; flex-direction: column; width: 100%; max-width: 480px; height: 70vh; max-height: 660px; min-height: 0; box-sizing: border-box; overflow: hidden; border: 1px solid var(--mci-border, #dce7ec); border-radius: 8px; background: var(--mci-bg-elevated, #fff); color: var(--mci-text, #244451); font-size: 25rpx; box-shadow: 0 12px 48px rgba(0, 0, 0, .18); }
.mci-device-schedule__heading { flex-shrink: 0; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px; border-bottom: 1px solid var(--mci-border, #dce7ec); }
.mci-device-schedule__body { flex: 1; height: 0; min-height: 0; box-sizing: border-box; padding: 0 24rpx 20rpx; }
.mci-device-schedule__title { min-width: 0; font-size: 15px; line-height: 1.4; font-weight: 700; }
/* 原生 button 的默认行高与 padding 会让文字偏上，所有按钮采用确定的触控高度和双向居中。 */
.mci-device-schedule button { display: flex; align-items: center; justify-content: center; box-sizing: border-box; min-height: 34px; padding: 0 10px; margin: 0; border: 1px solid var(--mci-border, #dce7ec); border-radius: 6px; background: var(--mci-bg-muted, #f6f9fb); color: var(--mci-text, #315767); font-size: 12px; line-height: 1; text-align: center; white-space: normal; }
.mci-device-schedule button::after { border: 0; }
.mci-device-schedule button[disabled] { opacity: .5; color: var(--mci-text-secondary, #526c78); background: var(--mci-bg-muted, #f6f9fb); border-color: var(--mci-border, #dce7ec); }
.mci-device-schedule button:not([disabled]):hover,.mci-device-schedule button:not([disabled]):active,.mci-device-schedule .mci-device-schedule__button--pressed { background: var(--mci-bg-hover, #eaf1f5); color: var(--mci-primary, #087da8); border-color: var(--mci-primary, #087da8); }
.mci-device-schedule button:focus-visible { outline: 2px solid var(--mci-primary, #087da8); outline-offset: 2px; }
.mci-device-schedule .mci-device-schedule__close { flex: 0 0 36px; width: 36px; height: 36px; padding: 0; }
.mci-device-schedule__close-icon { position: relative; width: 16px; height: 16px; pointer-events: none; }
.mci-device-schedule__close-icon::before,.mci-device-schedule__close-icon::after { content: ''; position: absolute; top: 7px; left: 0; width: 16px; height: 2px; border-radius: 1px; background: currentColor; transform: rotate(45deg); }
.mci-device-schedule__close-icon::after { transform: rotate(-45deg); }
.mci-device-schedule__hint { display: block; margin: 8px 0; color: var(--mci-text-secondary, #526c78); font-size: 12px; line-height: 1.5; }
.mci-device-schedule__batch { margin-bottom: 4px; }
.mci-device-schedule__batch-label { display: block; margin-bottom: 6px; color: var(--mci-text-secondary, #526c78); font-size: 12px; }
.mci-device-schedule__batch-row { display: grid; grid-template-columns: minmax(0, 1fr) 8px minmax(0, 1fr) auto auto; gap: 6px; align-items: center; }
.mci-device-schedule__batch-row .mci-device-schedule__input { justify-content: center; }
.mci-device-schedule__range-separator { text-align: center; color: var(--mci-text-secondary, #526c78); }
.mci-device-schedule .mci-device-schedule__preset { color: var(--mci-primary, #087da8); border-color: var(--mci-primary, #087da8); }
.mci-device-schedule__day { display: grid; grid-template-columns: 36px minmax(0, 1fr); gap: 6px; align-items: center; padding: 8px 0; border-bottom: 1px solid var(--mci-border, #e5edf0); }
.mci-device-schedule__weekday { font-weight: 650; }
.mci-device-schedule__input { display: flex; justify-content: space-between; align-items: center; gap: 6px; box-sizing: border-box; min-height: 34px; padding: 6px 8px; border: 1px solid var(--mci-border, #dce7ec); border-radius: 6px; background: var(--mci-bg-card, #fff); font-size: 13px; line-height: 1.3; }
.mci-device-schedule__input text { color: var(--mci-text-secondary, #526c78); }
.mci-device-schedule__times { grid-column: 1 / -1; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
.mci-device-schedule__result,.mci-device-schedule__report { margin-top: 12rpx; line-height: 1.7; overflow-wrap: anywhere; word-break: break-all; }
.mci-device-schedule__result text,.mci-device-schedule__report text { display: block; }
.mci-device-schedule__result { padding: 16rpx; background: var(--mci-bg-muted, #f4f8fa); border-radius: 6px; }
.mci-device-schedule__footer { flex-shrink: 0; padding: 10px 12px; border-top: 1px solid var(--mci-border, #dce7ec); background: var(--mci-bg-elevated, #fff); }
.mci-device-schedule__lock-note { display: block; margin-bottom: 8px; color: var(--mci-warning, #976016); font-size: 12px; line-height: 1.5; }
.mci-device-schedule__feedback { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 8px; color: var(--mci-text-secondary, #526c78); font-size: 12px; line-height: 1.5; }
.mci-device-schedule__feedback-detail { flex: none; color: var(--mci-primary, #087da8); padding: 3px 0 3px 6px; }
.mci-device-schedule__feedback--error { color: var(--mci-danger, #af332c); }
.mci-device-schedule__feedback--success { color: var(--mci-success, #168255); }
.mci-device-schedule__feedback--pending { color: var(--mci-warning, #976016); }
.mci-device-schedule__actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.mci-device-schedule__actions button { gap: 6px; min-width: 0; height: 40px; padding: 0 8px; font-size: 13px; font-weight: 600; white-space: nowrap; }
.mci-device-schedule__actions button text { line-height: 1; }
.mci-device-schedule .mci-device-schedule__send { background: var(--mci-primary, #087da8); color: var(--mci-on-primary, #fff); border-color: var(--mci-primary, #087da8); }
.mci-device-schedule .mci-device-schedule__send:not([disabled]):hover,.mci-device-schedule .mci-device-schedule__send:not([disabled]):active,.mci-device-schedule .mci-device-schedule__send.mci-device-schedule__button--pressed { background: var(--mci-primary-deep, #066889); color: var(--mci-on-primary, #fff); border-color: var(--mci-primary-deep, #066889); }
.mci-device-schedule__action-icon { position: relative; flex: 0 0 14px; width: 14px; height: 14px; box-sizing: border-box; pointer-events: none; }
.mci-device-schedule__action-icon--query { border: 1.5px solid currentColor; border-radius: 50%; width: 12px; height: 12px; flex-basis: 12px; margin-right: 2px; }
.mci-device-schedule__action-icon--query::after { content: ''; position: absolute; width: 5px; height: 1.5px; right: -4px; bottom: -2px; background: currentColor; transform: rotate(45deg); }
.mci-device-schedule__action-icon--refresh { border: 1.5px solid currentColor; border-right-color: transparent; border-radius: 50%; }
.mci-device-schedule__action-icon--refresh::after { content: ''; position: absolute; right: -1px; top: -2px; width: 4px; height: 4px; border-right: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor; }
.mci-device-schedule__action-icon--send::after { content: ''; position: absolute; left: 3px; top: 0; width: 6px; height: 11px; border-right: 2px solid currentColor; border-bottom: 2px solid currentColor; transform: rotate(45deg); }
</style>
