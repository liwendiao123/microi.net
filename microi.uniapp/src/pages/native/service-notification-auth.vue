<template>
  <view class="mci-notification-auth" :style="mciTokenStyle">
    <!-- #ifdef MP-WEIXIN -->
    <web-view v-if="authorizeUrl" :src="authorizeUrl" @error="handleError" />
    <!-- #endif -->
    <view v-if="errorMessage" class="mci-notification-auth__error">
      <text>{{ errorMessage }}</text>
      <button @tap="goBack">‹ 返回绑定页面</button>
    </view>
  </view>
</template>

<script>
import appConfig from '@/config.js'
import { getToken, getUser, post } from '@/utils/request.js'
import { buildFriendShare, buildTimelineShare } from '@/utils/share.js'
import { themeMixin } from '@/utils/theme.js'
import { createServiceNotificationClient, isServiceNotificationAuthorizeUrl } from '@/platform/service-notifications.mjs'

const bindingCheckInterval = 2500
const bindingCheckTimeout = 90000
const webViewErrorGracePeriod = 7500

export default {
  mixins: [themeMixin],
  data() { return { authorizeUrl: '', errorMessage: '请从服务号通知页面重新发起授权。' } },
  onLoad() {
    // 只接受本次页面事件通道，禁止通过分享参数或任意url参数打开网页。
    const channel = typeof this.getOpenerEventChannel === 'function' ? this.getOpenerEventChannel() : null
    if (!channel || typeof channel.once !== 'function') return
    channel.once('authorize', ({ url, identity } = {}) => {
      const current = this.identity()
      if (!current || current !== identity || !isServiceNotificationAuthorizeUrl(url, appConfig.apiBase, appConfig.osClient)) return
      this._bindingIdentity = identity
      this._bindingDeadline = Date.now() + bindingCheckTimeout
      this._bindingClient = createServiceNotificationClient({ request: post, getIdentity: this.identity,
        apiEngineKey: appConfig.serviceNotificationApiEngineKey, apiBase: appConfig.apiBase, osClient: appConfig.osClient })
      this.errorMessage = ''
      this.authorizeUrl = url
      this.startBindingChecks()
    })
  },
  onShow() { this._visible = true; this.startBindingChecks() },
  onHide() { this._visible = false; this.stopBindingChecks() },
  onUnload() { this._visible = false; this.finishWaiting('') },
  // 分享当前页面的空参数入口；接收者须自行发起绑定，不继承一次性授权地址。
  onShareAppMessage() { return buildFriendShare(this, 'pages/native/service-notification-auth') },
  onShareTimeline() { return buildTimelineShare(this, 'pages/native/service-notification-auth') },
  methods: {
    identity() {
      const userId = getUser()?.Id
      return getToken() && userId ? `${appConfig.apiBase}|${appConfig.osClient}|${userId}` : ''
    },
    startBindingChecks() {
      if (!this._visible || !this._bindingIdentity || this._bindingTimer != null) return
      this._bindingTimer = setInterval(() => this.checkBinding(), bindingCheckInterval)
    },
    stopBindingChecks() {
      clearInterval(this._bindingTimer)
      this._bindingTimer = null
      this._bindingClient?.cancel()
    },
    finishWaiting(message) {
      this.stopBindingChecks()
      this._bindingIdentity = ''
      this.errorMessage = message
      this.authorizeUrl = ''
    },
    async checkBinding() {
      if (this._bindingTimer == null) return
      if (this.identity() !== this._bindingIdentity) {
        this.finishWaiting('当前账号已切换。请返回后重新发起授权。')
        return
      }
      if (Date.now() >= this._bindingDeadline) {
        this.finishWaiting(this.errorMessage || '暂未确认绑定结果。请返回重新核验，必要时重新发起授权。')
        return
      }
      if (this._statusPending) return
      // WebView 的加载结果无法证明回调是否已写入。仅根据当前账号的服务端绑定状态自动返回。
      this._statusPending = true
      try {
        const status = await this._bindingClient.status()
        if (this._bindingTimer != null && this.identity() === this._bindingIdentity && status.BindingStatus === 'bound') {
          this.errorMessage = '服务号已绑定。'
          this.goBack()
        }
      } catch {
        // 保留授权页供用户操作，网络异常在核验时限内重试。
      } finally {
        this._statusPending = false
      }
    },
    handleError() {
      if (!this.authorizeUrl) return
      this.authorizeUrl = ''
      this.errorMessage = '授权网页未能打开。请返回核验绑定状态，再决定是否重试。'
      // 回调可能已经提交，短暂保留状态核验，避免让用户重复发起授权。
      this._bindingDeadline = Math.min(this._bindingDeadline, Date.now() + webViewErrorGracePeriod)
    },
    goBack() {
      this.finishWaiting(this.errorMessage || '请返回服务号通知页面。')
      uni.navigateBack({ fail: () => uni.redirectTo({ url: '/pages/native/service-notifications' }) })
    }
  }
}
</script>
<style scoped>
.mci-notification-auth { min-height: 100vh; color: var(--mci-text-primary); background: var(--mci-bg-base); }
.mci-notification-auth__error { padding: 48rpx 32rpx; font-size: 28rpx; line-height: 1.8; }
.mci-notification-auth__error button { margin-top: 32rpx; min-height: 88rpx; border-radius: var(--mci-radius-md, 6px); color: var(--mci-text-link); background: var(--mci-bg-card); }
.mci-notification-auth__error button::after { border-color: var(--mci-border); }
</style>
