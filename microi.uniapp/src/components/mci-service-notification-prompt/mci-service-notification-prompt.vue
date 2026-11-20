<template>
  <view v-if="prompt" class="mci-follow-prompt" :style="mciTokenStyle" @touchmove.stop.prevent @tap="dismiss">
    <!-- 居中显示且避开底部导航；遮罩、暂不关注、关闭按钮都可退出，不限制业务使用。 -->
    <view class="mci-follow-prompt__panel" role="dialog" aria-modal="true" :aria-label="title" @tap.stop>
      <view class="mci-follow-prompt__header">
        <view class="mci-follow-prompt__heading">
          <mci-symbol name="reminders" :size="48" />
          <text class="mci-follow-prompt__title">{{ title }}</text>
        </view>
        <button class="mci-follow-prompt__close" aria-label="关闭关注提醒" hover-class="mci-follow-prompt__pressed" @tap="dismiss"><view /></button>
      </view>
      <text class="mci-follow-prompt__note">关注服务号，接收与您相关的业务提醒。您也可以稍后再设置。<text class="mci-follow-prompt__hint">（关闭后7天内不再自动提醒）</text></text>
      <view class="mci-follow-prompt__actions">
        <button class="mci-follow-prompt__button mci-follow-prompt__button--secondary" hover-class="mci-follow-prompt__pressed" @tap="dismiss">暂不关注</button>
        <button class="mci-follow-prompt__button mci-follow-prompt__button--primary" hover-class="mci-follow-prompt__pressed" @tap="openServiceAccount">去关注</button>
      </view>
    </view>
  </view>
</template>

<script>
import appConfig from '@/config.js'
import { getToken, getUser, V8 } from '@/utils/request.js'
import { themeMixin } from '@/utils/theme.js'
import { hasFeature } from '@/platform/profile/index.js'
import MciSymbol from '@/components/mci-symbol/mci-symbol.vue'
import { createServiceAccountFollowClient } from '@/platform/service-account-follow-client.mjs'
import { createServiceNotificationPrompt } from '@/platform/service-notification-prompt.mjs'
import { getMiniProgramUpdateState, subscribeMiniProgramUpdate } from '@/platform/mini-program-update.js'

export default {
  name: 'MciServiceNotificationPrompt',
  components: { MciSymbol },
  mixins: [themeMixin],
  props: { active: Boolean, preview: Boolean },
  data() { return { prompt: null } },
  computed: { title() { return `关注${this.prompt?.AccountName || '通知服务号'}` } },
  watch: { active() { this.scheduleCheck() }, preview() { this.cancel(); this.scheduleCheck() } },
  mounted() {
    // #ifdef MP-WEIXIN
    if (!hasFeature('serviceNotifications') || !appConfig.serviceAccountFollowApiEngineKey) return
    this._client = createServiceAccountFollowClient({ apiEngineKey: appConfig.serviceAccountFollowApiEngineKey,
      apiBase: appConfig.apiBase, osClient: appConfig.osClient, getIdentity: this.identity, getToken,
      getDid: () => V8.getDid(), login: options => wx.login(options), request: options => uni.request(options) })
    this._promptController = createServiceNotificationPrompt({ getIdentity: this.identity, status: () => this._client.status(),
      getPreview: () => this.preview === true,
      readStorage: key => uni.getStorageSync(key), writeStorage: (key, value) => uni.setStorageSync(key, value),
      onChange: value => { this.prompt = value; this._promptIdentity = value ? this.identity() : '' }, isBlocked: this.blocked })
    // 只监听原生弹窗，不改写已有弹窗或回调；版本更新、日程和鉴权提示始终优先。
    this._modalCount = 0
    this._modalInterceptor = { invoke: () => { this._modalCount++; this.cancel() },
      complete: () => { this._modalCount = Math.max(0, this._modalCount - 1); this.scheduleCheck() } }
    if (typeof uni.addInterceptor === 'function') uni.addInterceptor('showModal', this._modalInterceptor)
    this._authChanged = () => { this._recheckAfterOpen = ''; this.cancel(); this.scheduleCheck() }
    uni.$on('mci:auth-changed', this._authChanged)
    this._unsubscribeUpdate = subscribeMiniProgramUpdate(() => this.scheduleCheck())
    this.scheduleCheck()
    // #endif
  },
  beforeUnmount() {
    this.cancel()
    if (this._modalInterceptor && typeof uni.removeInterceptor === 'function') uni.removeInterceptor('showModal', this._modalInterceptor)
    if (this._authChanged) uni.$off('mci:auth-changed', this._authChanged)
    this._unsubscribeUpdate?.()
  },
  methods: {
    identity() {
      const user = getUser()
      // 沿用原免提醒的设备、账号及服务号隔离，升级前关闭过的用户不会提前重弹。
      return getToken() && user?.Id ? JSON.stringify([appConfig.apiBase, appConfig.osClient, user.Id, appConfig.serviceNotificationApiEngineKey]) : ''
    },
    blocked() {
      const update = getMiniProgramUpdateState()
      return !this.active || this._modalCount > 0 || update.mandatory || update.updateReady
        || ['checking', 'downloading'].includes(update.status)
    },
    cancel() { clearTimeout(this._checkTimer); this._followAttempt = null; this._client?.cancel(); this._promptController?.cancel() },
    scheduleCheck() {
      clearTimeout(this._checkTimer)
      if (!this._promptController) return
      if (this.blocked()) { this.cancel(); return }
      // 首页首屏就绪后留出短暂阅读时间，切 Tab 不立即抢焦点；一分钟内最多检查一次。
      this._checkTimer = setTimeout(() => {
        // 从服务号回到首页时可提前核验一次，7 天免提醒仍控制弹窗。
        const refresh = Boolean(this._recheckAfterOpen && this.identity() === this._recheckAfterOpen)
        this._recheckAfterOpen = ''
        return this._promptController.check({ refresh })
      }, 1200)
    },
    dismiss() { this._promptController?.dismiss() },
    openServiceAccount() {
      const account = this.prompt, identity = this.identity()
      if (!account || this.blocked() || !identity || identity !== this._promptIdentity) return
      this.dismiss()
      // 在点击栈内同步调用微信原生 API，保留用户手势。
      // 微信自行显示“即将打开公众号”的确认；不跳中间页，不自动授权，也不把打开成功当成已关注。
      // #ifdef MP-WEIXIN
      const attempt = this._followAttempt = {}
      const showFailure = (error) => {
        if (attempt !== this._followAttempt || this.blocked() || identity !== this.identity()) return
        this._recheckAfterOpen = ''
        const message = String(error?.errMsg || error?.message || '')
        if (/cancel|deny|denied|取消|拒绝/i.test(message)) return
        uni.showModal({ title: '暂时无法打开服务号',
          content: `请在微信中搜索“${account.AccountName || '通知服务号'}”并关注，或稍后从“我的”页面重试。`, showCancel: false })
      }
      if (typeof wx === 'undefined' || typeof wx.openOfficialAccountProfile !== 'function') {
        uni.showModal({ title: '当前微信暂不支持直接打开',
          content: `请升级微信，或在微信中搜索“${account.AccountName || '通知服务号'}”并关注。`, showCancel: false })
        this._followAttempt = null
        return
      }
      try {
        this._recheckAfterOpen = identity
        wx.openOfficialAccountProfile({ username: account.Username, fail: showFailure,
          complete: () => { if (this._followAttempt === attempt) this._followAttempt = null } })
      } catch (error) { showFailure(error); this._followAttempt = null }
      // #endif
    }
  }
}
</script>

<style scoped>
.mci-follow-prompt { position: fixed; inset: 0; z-index: 1100; display: flex; align-items: center; justify-content: center; padding: 32rpx 24rpx; box-sizing: border-box; background: var(--mci-bg-mask); color: var(--mci-text-primary); }
.mci-follow-prompt__panel { width: 100%; max-width: 640rpx; max-height: 75vh; overflow-y: auto; padding: 20rpx 28rpx 24rpx; box-sizing: border-box; background: var(--mci-bg-elevated); border: 1px solid var(--mci-border-color); border-radius: var(--mci-radius-md); animation: mci-follow-enter .18s ease-out; }
.mci-follow-prompt__header { display: flex; align-items: center; justify-content: space-between; }
.mci-follow-prompt__heading { display: flex; align-items: center; gap: 12rpx; min-width: 0; flex: 1; }
.mci-follow-prompt__close { display: flex; align-items: center; justify-content: center; width: 88rpx; height: 88rpx; padding: 0; margin: 0; background: var(--mci-bg-base); color: var(--mci-text-secondary); border: 1px solid var(--mci-border-color); border-radius: var(--mci-radius-md); }
.mci-follow-prompt__close view { position: relative; width: 28rpx; height: 28rpx; }
.mci-follow-prompt__close view::before, .mci-follow-prompt__close view::after { content: ''; position: absolute; top: 13rpx; left: 0; width: 28rpx; height: 2px; background: currentColor; transform: rotate(45deg); }
.mci-follow-prompt__close view::after { transform: rotate(-45deg); }
.mci-follow-prompt__title { display: block; font-size: 32rpx; font-weight: 700; line-height: 1.5; overflow-wrap: anywhere; }
.mci-follow-prompt__note { display: block; margin: 12rpx 0 24rpx; color: var(--mci-text-secondary); font-size: 26rpx; line-height: 1.65; }
.mci-follow-prompt__actions { display: flex; align-items: stretch; gap: 16rpx; }
.mci-follow-prompt__button { display: flex; flex: 1; min-width: 0; align-items: center; justify-content: center; min-height: 88rpx; margin: 0; padding: 12rpx 8rpx; border: 1px solid var(--mci-border-color); border-radius: var(--mci-radius-md); font-size: 27rpx; line-height: 1.4; }
.mci-follow-prompt__button--primary { background: var(--mci-color-primary); color: var(--mci-text-on-primary); border-color: var(--mci-color-primary); }
.mci-follow-prompt__button--secondary { background: var(--mci-bg-base); color: var(--mci-text-secondary); }
.mci-follow-prompt__button::after, .mci-follow-prompt__close::after { border: none; }
.mci-follow-prompt__hint { display: inline; margin-left: 4rpx; font-size: 23rpx; color: var(--mci-text-secondary); }
.mci-follow-prompt__pressed { opacity: .8; }
.mci-follow-prompt__button:focus-visible, .mci-follow-prompt__close:focus-visible { outline: 2px solid var(--mci-text-link); outline-offset: 2px; }
@keyframes mci-follow-enter { from { opacity: 0; transform: scale(.98); } to { opacity: 1; transform: scale(1); } }
@media (prefers-reduced-motion: reduce) { .mci-follow-prompt__panel { animation: none; } }
</style>
