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
import { getToken, getUser } from '@/utils/request.js'
import { buildFriendShare, buildTimelineShare } from '@/utils/share.js'
import { themeMixin } from '@/utils/theme.js'
import { isServiceNotificationAuthorizeUrl } from '@/platform/service-notifications.mjs'
export default {
  mixins: [themeMixin],
  data() { return { authorizeUrl: '', errorMessage: '请从服务号通知页面重新发起授权。' } },
  onLoad() {
    // 只接受本次页面事件通道，禁止通过分享参数或任意url参数打开网页。
    const channel = typeof this.getOpenerEventChannel === 'function' ? this.getOpenerEventChannel() : null
    if (!channel || typeof channel.once !== 'function') return
    channel.once('authorize', ({ url, identity } = {}) => {
      const current = getToken() ? `${appConfig.apiBase}|${appConfig.osClient}|${getUser()?.Id || ''}` : ''
      if (!current || current !== identity || !isServiceNotificationAuthorizeUrl(url, appConfig.apiBase, appConfig.osClient)) return
      this.authorizeUrl = url; this.errorMessage = ''
    })
  },
  onUnload() { this.authorizeUrl = '' },
  // 分享当前页面的空参数入口；接收者须自行发起绑定，不继承一次性授权地址。
  onShareAppMessage() { return buildFriendShare(this, 'pages/native/service-notification-auth') },
  onShareTimeline() { return buildTimelineShare(this, 'pages/native/service-notification-auth') },
  methods: {
    handleError() { this.authorizeUrl = ''; this.errorMessage = '授权网页未能打开。请返回重试；若持续失败，请联系管理员核对小程序业务域名与服务号网页授权域名。' },
    goBack() { uni.navigateBack({ fail: () => uni.redirectTo({ url: '/pages/native/service-notifications' }) }) }
  }
}
</script>
<style scoped>
.mci-notification-auth { min-height: 100vh; color: var(--mci-text-primary); background: var(--mci-bg-base); }
.mci-notification-auth__error { padding: 48rpx 32rpx; font-size: 28rpx; line-height: 1.8; }
.mci-notification-auth__error button { margin-top: 32rpx; min-height: 88rpx; border-radius: var(--mci-radius-md, 6px); color: var(--mci-text-link); background: var(--mci-bg-card); }
.mci-notification-auth__error button::after { border-color: var(--mci-border); }
</style>
