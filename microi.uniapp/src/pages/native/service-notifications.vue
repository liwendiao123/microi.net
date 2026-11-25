<template>
  <mci-page-shell title="服务号通知" subtitle="账号授权与关注状态" :style="mciTokenStyle" @back="goBack">
    <view class="mci-service-notifications">
      <view class="mci-service-notifications__card">
        <image class="mci-service-notifications__icon" src="/static/xjy/business/tixing.png" mode="aspectFit" />
        <view v-if="loading" class="mci-service-notifications__skeleton" aria-label="正在核验绑定状态">
          <view /><view /><view />
        </view>
        <template v-else>
          <text class="mci-service-notifications__title">{{ errorMessage ? '暂时无法核验' : presentation.title }}</text>
          <text class="mci-service-notifications__note">{{ errorMessage || presentation.note }}</text>
          <text v-if="status.AccountName" class="mci-service-notifications__account">通知服务号：{{ status.AccountName }}</text>
        </template>
        <!-- #ifdef MP-WEIXIN -->
        <button v-if="!loading && !errorMessage && presentation.action === 'authorize'" class="mci-service-notifications__button" hover-class="mci-service-notifications__pressed" :disabled="busy" :loading="busy" @tap="authorize">
          <image src="/static/xjy/user/users.png" mode="aspectFit" /><text>{{ busy ? '正在准备授权' : '授权并绑定当前账号' }}</text>
        </button>
        <button v-if="!loading && !errorMessage && presentation.followLabel" class="mci-service-notifications__button mci-service-notifications__button--secondary" hover-class="mci-service-notifications__pressed" :disabled="busy" @tap="follow">
          <image src="/static/xjy/business/tixing.png" mode="aspectFit" /><text>{{ presentation.followLabel }}</text>
        </button>
        <!-- #endif -->
        <button class="mci-service-notifications__button mci-service-notifications__button--secondary" hover-class="mci-service-notifications__pressed" :disabled="loading || busy" @tap="refresh">
          <text>↻</text><text>重新核验状态</text>
        </button>
      </view>
      <view class="mci-service-notifications__help">
        <text v-if="!loading && !errorMessage && presentation.action === 'authorize'">请用关注服务号的微信确认绑定。</text>
        <text>仅接收当前账号有权限的业务提醒；此操作不会补发历史消息。</text>
        <!-- #ifndef MP-WEIXIN -->
        <text>请在微信小程序内完成授权和关注操作。</text>
        <!-- #endif -->
      </view>
    </view>
  </mci-page-shell>
</template>

<script>
import appConfig from '@/config.js'
import { getToken, getUser, post, V8 } from '@/utils/request.js'
import { buildFriendShare, buildTimelineShare } from '@/utils/share.js'
import { themeMixin } from '@/utils/theme.js'
import { getProfileRoute } from '@/platform/profile/index.js'
import { createServiceNotificationClient, describeServiceNotificationState } from '@/platform/service-notifications.mjs'
import { createServiceAccountFollowClient } from '@/platform/service-account-follow-client.mjs'

export default {
  mixins: [themeMixin],
  data() { return { status: {}, loading: true, busy: false, errorMessage: '' } },
  computed: { presentation() { return describeServiceNotificationState(this.status) } },
  onLoad() {
    // #ifdef MP-WEIXIN
    if (appConfig.serviceAccountFollowApiEngineKey) {
      this._followClient = createServiceAccountFollowClient({ apiEngineKey: appConfig.serviceAccountFollowApiEngineKey,
        apiBase: appConfig.apiBase, osClient: appConfig.osClient, getIdentity: this.identity, getToken,
        getDid: () => V8.getDid(), login: options => wx.login(options), request: options => uni.request(options) })
    }
    // #endif
    this._bindingClient = createServiceNotificationClient({ request: post, getIdentity: this.identity,
      apiEngineKey: appConfig.serviceNotificationApiEngineKey, apiBase: appConfig.apiBase, osClient: appConfig.osClient,
      verifyFollow: this._followClient ? () => this._followClient.status() : undefined })
  },
  onShow() { this.refresh() },
  onHide() { this.cancelRequests(); this.busy = false },
  onUnload() { this.cancelRequests() },
  onShareAppMessage() { return buildFriendShare(this, 'pages/native/service-notifications') },
  onShareTimeline() { return buildTimelineShare(this, 'pages/native/service-notifications') },
  methods: {
    identity() { return getToken() ? `${appConfig.apiBase}|${appConfig.osClient}|${getUser()?.Id || ''}` : '' },
    cancelRequests() {
      this._requestRevision = (this._requestRevision || 0) + 1
      this._bindingClient?.cancel()
      this._followClient?.cancel()
    },
    async refresh() {
      const revision = this._requestRevision = (this._requestRevision || 0) + 1
      if (!getToken() || !getUser()?.Id) {
        this.loading = false; this.status = {}; this.errorMessage = '请先登录后开启服务号通知。'
        uni.navigateTo({ url: getProfileRoute('login', '/pages/login/index') })
        return
      }
      this.loading = true; this.status = {}; this.errorMessage = ''
      try { const status = await this._bindingClient.status(); if (revision === this._requestRevision) this.status = status }
      catch (error) { if (revision === this._requestRevision) this.errorMessage = error.message }
      finally { if (revision === this._requestRevision) this.loading = false }
    },
    async authorize() {
      if (this.busy) return
      const revision = this._requestRevision, startingIdentity = this.identity()
      this.busy = true
      try {
        // 已接入身份核验的小程序由业务确认弹窗发起绑定，避免依赖嵌入授权网页。
        if (this._followClient) {
          const confirmed = await new Promise(resolve => uni.showModal({
            title: '绑定服务号通知',
            content: `将使用当前微信，把${this.status.AccountName || '通知服务号'}绑定到当前业务账号，以接收服务提醒。`,
            confirmText: '确认绑定',
            success: ({ confirm }) => resolve(confirm),
            fail: () => resolve(false)
          }))
          if (!confirmed || revision !== this._requestRevision || startingIdentity !== this.identity()) return
          await this._bindingClient.bindMiniProgram(() => new Promise((resolve, reject) => wx.login({
            timeout: 5000,
            success: ({ code }) => resolve(code),
            fail: () => reject(new Error('微信身份获取失败，请重试。'))
          })))
          this.busy = false
          await this.refresh()
          return
        }
        const url = await this._bindingClient.authorize(), identity = this.identity()
        // 一次性授权地址仅经页面事件通道传递，不进入路由、存储、分享或日志。
        uni.navigateTo({ url: '/pages/native/service-notification-auth',
          success: (result) => result.eventChannel.emit('authorize', { url, identity }),
          fail: () => uni.showModal({ title: '无法打开授权页', content: '请稍后重试。', showCancel: false }) })
      } catch (error) {
        // 离页/退出后的取消是失效响应，不能在另一个页面弹出旧账号的错误。
        if (revision === this._requestRevision && startingIdentity === this.identity()) uni.showModal({ title: '授权未完成', content: error.message, showCancel: false })
      }
      finally { if (revision === this._requestRevision) this.busy = false }
    },
    follow() {
      // #ifdef MP-WEIXIN
      if (typeof wx === 'undefined' || typeof wx.openOfficialAccountProfile !== 'function') {
        uni.showModal({ title: '暂不支持打开服务号', content: '请升级微信后重试，或在微信中搜索上方服务号名称查看关注状态。', showCancel: false }); return
      }
      wx.openOfficialAccountProfile({ username: this.status.Username,
        fail: () => uni.showModal({ title: '未能打开服务号', content: '请在微信中搜索上方服务号名称，查看关注状态后返回核验。', showCancel: false }) })
      // #endif
    },
    goBack() { uni.navigateBack({ fail: () => uni.switchTab({ url: '/pages/profile/index' }) }) }
  }
}
</script>

<style scoped>
.mci-service-notifications { padding: 32rpx 24rpx calc(32rpx + var(--mci-safe-bottom)); color: var(--mci-text-primary); }
.mci-service-notifications__card { padding: 32rpx 28rpx; border: 1px solid var(--mci-border); border-radius: var(--mci-radius-lg, 8px); background: var(--mci-bg-card, var(--mci-bg-surface)); }
.mci-service-notifications__icon { display: block; width: 64rpx; height: 64rpx; margin-bottom: 24rpx; }
.mci-service-notifications__title { display: block; font-size: 34rpx; font-weight: 700; line-height: 1.45; }
.mci-service-notifications__note, .mci-service-notifications__account { display: block; margin-top: 16rpx; font-size: 26rpx; line-height: 1.7; color: var(--mci-text-secondary); overflow-wrap: anywhere; }
.mci-service-notifications__account { font-weight: 600; color: var(--mci-text-primary); }
.mci-service-notifications__button { display: flex; align-items: center; justify-content: center; gap: 12rpx; min-height: 88rpx; margin: 24rpx 0 0; padding: 16rpx; border: 1px solid var(--mci-color-primary); border-radius: var(--mci-radius-md, 6px); background: var(--mci-color-primary); color: var(--mci-text-on-primary, #fff); font-size: 27rpx; line-height: 1.4; }
.mci-service-notifications__button::after { border: none; }
.mci-service-notifications__button image { width: 32rpx; height: 32rpx; }
.mci-service-notifications__button--secondary { background: var(--mci-bg-base); color: var(--mci-text-link, var(--mci-color-primary)); border-color: var(--mci-border); }
.mci-service-notifications__button[disabled] { background: var(--mci-bg-base); color: var(--mci-text-secondary); border-color: var(--mci-border); opacity: .7; }
.mci-service-notifications__button:focus-visible { outline: 2px solid var(--mci-text-link); outline-offset: 2px; }
.mci-service-notifications__pressed { opacity: .8; }
.mci-service-notifications__help { padding: 24rpx 8rpx; color: var(--mci-text-secondary); font-size: 24rpx; line-height: 1.8; }
.mci-service-notifications__help text { display: block; margin-bottom: 12rpx; }
.mci-service-notifications__skeleton view { height: 26rpx; margin: 18rpx 0; border-radius: 4px; background: var(--mci-border); animation: binding-pulse 1.2s ease-in-out infinite alternate; }
.mci-service-notifications__skeleton view:first-child { width: 70%; height: 40rpx; }
@keyframes binding-pulse { to { opacity: .35; } }
@media (prefers-reduced-motion: reduce) { .mci-service-notifications__skeleton view { animation: none; } }
</style>
