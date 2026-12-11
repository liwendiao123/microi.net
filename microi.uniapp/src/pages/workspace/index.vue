<template>
  <view class="home-page" :style="mciTokenStyle">
    <view class="home-header mci-safe-top">
      <image v-if="xjyAssets.waterHero" class="header-water" :src="xjyAssets.waterHero" mode="aspectFill" />
      <mci-water-motion tone="dark" mode="hero" />
      <view class="header-shade"></view>
      <view class="topbar">
        <view class="brand">
          <image class="brand-logo" :src="logoUrl" mode="aspectFill" />
          <view class="brand-copy">
            <text class="brand-name">{{ appConfig.platformName }}</text>
            <text class="brand-subtitle">{{ appConfig.workspaceSubTitle }}</text>
          </view>
        </view>
        <view class="topbar-actions">
          <view v-if="featureEnabled('scan')" class="icon-button icon-button--scan" hover-class="icon-button--pressed" @tap="handleScan">
            <image :src="xjyAssets.scan" mode="aspectFit" />
          </view>
          <view v-if="messagesVisible" class="icon-button" hover-class="icon-button--pressed" @tap="goMessages">
            <image src="/static/tab-message.png" mode="aspectFit" />
          </view>
        </view>
      </view>

      <view class="welcome-row">
        <view>
          <text class="welcome-title">{{ welcomeText }}</text>
          <text class="welcome-note">{{ welcomeIdentity }}</text>
          <text class="welcome-date">{{ todayText }}</text>
        </view>
        <view v-if="!isLoggedIn" class="login-button" @tap="goLogin">登录</view>
      </view>

      <view v-if="featureEnabled('business')" class="metrics" :class="{ 'is-loading': summaryLoading || homeMenuLoading }">
        <template v-if="homeMenuLoading">
          <view v-for="index in 4" :key="`loading-${index}`" class="metric" aria-hidden="true">
            <view class="metric-value metric-skeleton"></view>
            <view class="metric-label metric-label-skeleton"></view>
          </view>
        </template>
        <template v-else>
        <view v-for="metric in metrics" :key="metric.key" class="metric" @tap="openModule(metric.key)">
          <view v-if="summaryLoading" class="metric-value metric-skeleton"></view>
          <text v-else class="metric-value">{{ compactNumber(metric.value) }}</text>
          <text class="metric-label">{{ metric.label }}</text>
        </view>
        </template>
      </view>
    </view>

    <scroll-view
      class="home-scroll"
      scroll-y
      refresher-enabled
      :refresher-triggered="refreshing"
      @scroll="dismissScrolledMenu"
      @refresherrefresh="refreshAll"
    >
      <view class="home-content">
        <view v-if="workspaceNotices.length" class="workspace-notices">
          <text class="workspace-notices__heading">服务提醒</text>
          <view class="workspace-notices__grid">
            <view v-for="notice in workspaceNotices" :key="notice.key" class="workspace-notice" :class="{ 'workspace-notice--warning': notice.tone === 'warning', 'workspace-notice--single': workspaceNotices.length === 1 }" hover-class="quick-item--pressed" @tap="openWorkspaceNotice(notice)">
              <view v-if="workspaceNotices.length === 1" class="workspace-notice__total">
                <text class="workspace-notice__count">{{ compactNumber(notice.count) }}</text>
                <text class="workspace-notice__unit">待处理</text>
              </view>
              <view class="workspace-notice__body">
                <text class="workspace-notice__title">{{ notice.title }}</text>
                <text v-if="workspaceNotices.length === 1 && notice.detail" class="workspace-notice__detail">{{ notice.detail }}</text>
                <view v-else-if="notice.metrics && notice.metrics.length" class="workspace-notice__metrics">
                  <view v-for="metric in notice.metrics" :key="metric.label" class="workspace-notice__metric">
                    <text class="workspace-notice__value" :class="{ 'workspace-notice__value--zero': metric.value === 0 }">{{ compactNumber(metric.value) }}</text>
                    <text class="workspace-notice__label">{{ metric.label }}</text>
                  </view>
                </view>
                <text v-else class="workspace-notice__detail">{{ notice.detail }}</text>
              </view>
              <text v-if="workspaceNotices.length === 1" class="workspace-notice__arrow" aria-hidden="true">›</text>
            </view>
          </view>
        </view>
        <view v-if="workspaceNoticesError" class="home-permission-note" @tap="loadWorkspaceNotices"><text>待办提醒更新失败</text><text>↻ 重试</text></view>
        <!-- #ifdef MP-WEIXIN -->
        <!-- 暂时隐藏首页公众号关注栏，保留组件代码以便后续恢复。 -->
        <!-- <official-account class="home-official-account" /> -->
        <!-- #endif -->
        <!-- 权限未确定时只展示不可点击的结构占位，不泄露未授权菜单或借用上一账号内容。 -->
        <view v-if="homeMenuLoading" class="home-loading" aria-label="工作台加载中">
          <view class="section-heading home-loading__heading">
            <view><view class="home-skeleton home-skeleton--heading"></view><view class="home-skeleton home-skeleton--subtitle"></view></view>
          </view>
          <view class="quick-grid">
            <view v-for="index in 8" :key="index" class="quick-item">
              <view class="home-skeleton home-skeleton--icon"></view>
              <view class="home-skeleton home-skeleton--name"></view>
            </view>
          </view>
          <view v-for="groupIndex in 2" :key="groupIndex" class="business-section home-loading__section">
            <view class="group-heading"><view class="home-skeleton home-skeleton--heading"></view></view>
            <view class="module-grid">
              <view v-for="index in 8" :key="index" class="module-item">
                <view class="home-skeleton home-skeleton--icon"></view>
                <view class="home-skeleton home-skeleton--name"></view>
              </view>
            </view>
          </view>
        </view>
        <template v-else>
        <view v-if="homeMenuError && (quickEntries.length || visibleBusinessGroups.length)" class="home-permission-note" @tap="refreshAll">
          <text>部分功能暂未加载</text><text>↻ 重试</text>
        </view>
        <view v-if="quickEntries.length" class="section-heading">
          <view>
            <text class="section-title">快捷处理</text>
            <text class="section-subtitle">按当前角色优先展示常用工作</text>
          </view>
          <view v-if="featureEnabled('businessCatalog')" class="text-action" @tap="goCatalog">全部</view>
        </view>

        <view v-if="quickEntries.length" class="quick-grid">
          <view
            v-for="item in quickEntries"
            :key="item.key"
            class="quick-item"
            hover-class="quick-item--pressed"
            @tap="openModule(item.key)"
          >
            <view class="quick-icon" :style="{ backgroundColor: `${item.accent}14` }">
              <image :src="item.icon" mode="aspectFit" />
              <text v-if="item.badgeKey && summary.tasks" class="quick-badge">{{ compactNumber(summary.tasks) }}</text>
            </view>
            <text class="quick-title">{{ item.title }}</text>
          </view>
        </view>

        <view
          v-for="(group, groupIndex) in visibleBusinessGroups"
          :key="group.key"
          class="business-section"
          :style="{ animationDelay: `${groupIndex * 55}ms` }"
        >
          <view class="group-heading">
            <view class="group-mark" :style="{ backgroundColor: group.accent }"></view>
            <view class="group-copy">
              <text class="group-title">{{ group.title }}</text>
              <text class="group-subtitle">{{ group.subtitle }}</text>
            </view>
          </view>
          <view v-if="group.items.length" class="module-grid">
            <view
              v-for="item in group.items"
              :key="item.key"
              :id="item.items ? `workspace-menu-${item.menuId}` : undefined"
              class="module-item"
              hover-class="module-item--pressed"
              :role="item.items ? 'button' : undefined"
              :tabindex="item.items ? 0 : undefined"
              :aria-expanded="item.items ? menuPopoverId === item.menuId && !!menuPopoverLayout : undefined"
              @tap="item.items ? toggleMenuSection(item.menuId) : openModule(item.key)"
              @keydown.enter="item.items && toggleMenuSection(item.menuId)"
              @keydown.esc="item.items && closeMenuSection()"
            >
              <view class="module-icon" :class="{ 'module-icon--scan': item.icon && item.icon === xjyAssets.scan }">
                <mci-symbol v-if="item.symbol" :name="item.symbol" :size="66" />
                <image v-else :src="item.icon" mode="aspectFit" />
                <text v-if="item.badgeKey && summary.tasks" class="module-badge">{{ compactNumber(summary.tasks) }}</text>
              </view>
              <text class="module-name">{{ item.title }}</text>
            </view>
          </view>
        </view>

        <view v-if="isLoggedIn && !quickEntries.length && !visibleBusinessGroups.length" class="home-empty">
          <view class="home-empty__icon"><text>▤</text></view>
          <text class="home-empty__title">{{ homeMenuError ? '工作台暂未加载' : '暂无可用功能' }}</text>
          <text class="home-empty__note">{{ homeMenuError ? '请检查网络后重试' : '请联系管理员配置菜单权限' }}</text>
          <view v-if="homeMenuError" class="home-empty__retry" hover-class="home-empty__retry--pressed" @tap="refreshAll"><text>↻ 重新加载</text></view>
        </view>
        <view v-else class="service-promise">
          <view class="promise-line"></view>
          <text class="promise-title">{{ appConfig.promiseTitle }}</text>
          <text class="promise-text">{{ appConfig.promiseText }}</text>
        </view>
        </template>
        <view class="mci-tabbar-spacer" aria-hidden="true" />
      </view>
    </scroll-view>
    <view v-if="activeMenuSection && menuPopoverLayout" class="workspace-menu-layer">
      <view class="workspace-menu-layer__outside" @tap="closeMenuSection" @touchmove.stop.prevent />
      <view
        class="workspace-menu-popover"
        :class="{ 'workspace-menu-popover--above': menuPopoverLayout.opensAbove }"
        :style="{ left: menuPopoverLayout.left + 'px', top: menuPopoverLayout.top + 'px', width: menuPopoverLayout.width + 'px' }"
        role="dialog"
        :aria-label="activeMenuSection.title"
        @keydown.esc.stop="closeMenuSection"
      >
        <view class="workspace-menu-popover__pointer" :style="{ left: menuPopoverLayout.pointerLeft + 'px' }" aria-hidden="true" />
        <view class="workspace-menu-popover__controls" :style="{ height: menuPopoverLayout.controlsHeight + 'px' }">
          <button class="workspace-menu-popover__close" aria-label="关闭菜单" @tap="closeMenuSection">×</button>
        </view>
        <scroll-view scroll-y :style="{ height: menuPopoverLayout.contentHeight + 'px' }">
          <view
            class="workspace-menu-popover__items"
            :class="{ 'workspace-menu-popover__items--single': activeMenuSection.items.length === 1 }"
            :style="{ paddingBottom: menuPopoverLayout.bottomPadding + 'px' }"
          >
            <button
              v-for="item in activeMenuSection.items"
              :key="item.menuId"
              class="workspace-menu-popover__entry"
              :style="{ height: menuPopoverLayout.rowHeight + 'px' }"
              hover-class="workspace-menu-popover__entry--pressed"
              @tap="openMenuSectionItem(item)"
            >
              <text class="workspace-menu-popover__entry-label">{{ item.title }}</text>
              <text class="workspace-menu-popover__entry-arrow" aria-hidden="true">›</text>
            </button>
          </view>
        </scroll-view>
      </view>
    </view>
    <mci-ai-launcher />
    <!-- #ifdef MP-WEIXIN -->
    <mci-service-notification-prompt :active="homeVisible && isLoggedIn && !homeMenuLoading && !summaryLoading && !refreshing" />
    <!-- #endif -->
  </view>
</template>

<script>
import { buildFriendShare, buildTimelineShare } from '@/utils/share.js'
import appConfig from '@/config.js'
import MciServiceNotificationPrompt from '@/components/mci-service-notification-prompt/mci-service-notification-prompt.vue'
import MciSymbol from '@/components/mci-symbol/mci-symbol.vue'
import { getToken, getUser, removeToken } from '@/utils/request.js'
import { getSysConfig, getServerPath, messageTabBarEnabled } from '@/utils/sysconfig.js'
import { themeMixin } from '@/utils/theme.js'
import {
  businessGroups,
  quickActions,
  getBusinessEntry,
  getRoleProfile
} from '@/platform/business.js'
import { callApiEngine, canOpenBusinessEntry, loadMenuTree, openBusiness, scanDevice } from '@/platform/business-runtime.js'
import { isBusinessEntryVisibleForRole } from '@/platform/menu-resolution.mjs'
import { openModuleEntry } from '@/platform/module-navigation.mjs'
import { loadAccessibleModuleGroups } from '@/platform/module-registry.js'
import { positionWorkspaceMenu, resolveWorkspaceMenuSections } from '@/platform/workspace-group-state.mjs'
import { loadSummarySnapshot, readSummarySnapshot, warmPrimaryTabs } from '@/platform/preload.js'
import { hasFeature, getProfileRoute } from '@/platform/profile/index.js'
import { captureInvitation } from '@/platform/invitation.js'
import tenantRuntime from '@/generated/tenant-runtime.js'

export default {
  components: { MciServiceNotificationPrompt, MciSymbol },
  onShareAppMessage() { return buildFriendShare(this, 'pages/workspace/index') },
  onShareTimeline() { return buildTimelineShare(this, 'pages/workspace/index') },
  mixins: [themeMixin],
  data() {
    return {
      appConfig,
      statusBarHeight: 0,
      logoUrl: appConfig.logoUrl,
      isLoggedIn: false,
      homeVisible: false,
      currentUser: {},
      businessGroups,
      runtimeBusinessGroups: [],
      workspaceMenuSections: {},
      menuPopoverId: '',
      menuPopoverLayout: null,
      menuPopoverRequestId: 0,
      businessEntryVisibility: {},
      businessPermissionRequestId: 0,
      businessPermissionIdentity: '',
      businessPermissionsReady: false,
      businessPermissionsLoading: false,
      businessPermissionsError: '',
      runtimeModuleRequestId: 0,
      runtimeModulesReady: false,
      runtimeModulesError: '',
      summary: { orders: 0, devices: 0, services: 0, tasks: 0, customers: 0 },
      summaryLoading: false,
      refreshing: false,
      summaryRequestId: 0,
      workspaceNotices: [],
      workspaceNoticesError: false,
      workspaceNoticesRequestId: 0,
      workspaceNoticesTimer: null,
      workspaceNoticesLoading: false
    }
  },
  computed: {
    messagesVisible() {
      return this.featureEnabled('messages') && messageTabBarEnabled.value
    },
    homeMenuLoading() {
      return this.isLoggedIn && (!this.businessPermissionsReady ||
        (this.featureEnabled('dynamicModules') && !this.runtimeModulesReady))
    },
    homeMenuError() {
      return this.businessPermissionsError || this.runtimeModulesError
    },
    roleProfile() {
      return getRoleProfile(this.currentUser)
    },
    welcomeText() {
      if (!this.isLoggedIn) return appConfig.guestWelcomeText
      const name = this.currentUser.Name || this.currentUser.Account || '您好'
      const hour = new Date().getHours()
      const greeting = hour < 6 ? '夜深了' : hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好'
      return `${name}，${greeting}`
    },
    welcomeIdentity() {
      if (!this.isLoggedIn) return appConfig.workspaceSubTitle
      return this.roleProfile.identityText || this.roleProfile.roleText
    },
    todayText() {
      const now = new Date()
      const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
      return `${now.getMonth() + 1}月${now.getDate()}日 ${weekdays[now.getDay()]}`
    },
    metrics() {
      let items
      if (this.roleProfile.isCustomer) {
        items = [
          { key: 'orders', label: '我的合同', value: this.summary.orders },
          { key: 'devices', label: '我的设备', value: this.summary.devices },
          { key: 'tasks', label: '售后进度', value: this.summary.tasks },
          { key: 'serviceRecords', label: '服务记录', value: this.summary.services }
        ]
      } else if (this.roleProfile.isService) {
        items = [
          { key: 'tasks', label: '待处理任务', value: this.summary.tasks },
          { key: 'customers', label: '服务客户', value: this.summary.customers },
          { key: 'serviceRecords', label: '服务记录', value: this.summary.services },
          { key: 'devices', label: '客户设备总数', value: this.summary.devices }
        ]
      } else if (this.roleProfile.isSales) {
        items = [
          { key: 'customers', label: '我的客户', value: this.summary.customers },
          { key: 'orders', label: '我的订单总数', value: this.summary.orders },
          { key: 'serviceRecords', label: '服务记录', value: this.summary.services },
          { key: 'tasks', label: '协同任务', value: this.summary.tasks }
        ]
      } else {
        items = [
          { key: 'tasks', label: '待处理任务', value: this.summary.tasks },
          { key: 'customers', label: '全部客户', value: this.summary.customers },
          { key: 'orders', label: '合同订单总数', value: this.summary.orders },
          { key: 'devices', label: '客户设备总数', value: this.summary.devices }
        ]
      }
      return items.filter((item) => this.isHomeEntryVisible(item.key))
    },
    visibleBusinessGroups() {
      // 板块由其授权菜单汇总，不再按角色名称提前排除整个板块。
      return this.businessGroups
        .map((group) => ({
          ...group,
          items: (group.items || []).filter((item) =>
            isBusinessEntryVisibleForRole(item, this.roleProfile) && this.isHomeEntryVisible(item.key)
          ).concat((group.menuSections || []).map((section) => this.workspaceMenuSections[section.menuId]).filter(Boolean))
        }))
        .filter((group) => group.items.length)
        .concat(this.runtimeBusinessGroups)
    },
    activeMenuSection() {
      return this.workspaceMenuSections[this.menuPopoverId]
    },
    quickEntries() {
      const keys = [...this.roleProfile.primaryActions, ...quickActions]
      const unique = [...new Set(keys)].slice(0, 8)
      const configured = unique
        .map((key) => ({ key, ...getBusinessEntry(key) }))
        .filter((item) => item.title && this.isHomeEntryVisible(item.key))
      if (configured.length || !this.runtimeBusinessGroups.length) return configured
      return this.runtimeBusinessGroups.flatMap((group) => group.items || []).slice(0, 8)
    }
  },
  onLoad(options) {
    captureInvitation(options || {})
    try {
      const info = uni.getWindowInfo()
      this.statusBarHeight = info.statusBarHeight || 0
    } catch (e) {
      try { this.statusBarHeight = uni.getSystemInfoSync().statusBarHeight || 0 } catch (error) {}
    }
    this.loadBrand()
    const summary = readSummarySnapshot()
    if (summary) this.summary = summary
    warmPrimaryTabs(80)
  },
  onShow() {
    this.homeVisible = true
    this.stopWorkspaceNotices()
    const token = getToken()
    const currentUser = getUser() || {}
    this.isLoggedIn = !!token && !!currentUser.Id
    this.currentUser = this.isLoggedIn ? currentUser : {}
    const identity = this.isLoggedIn ? String(currentUser.Id) : ''
    if (identity !== this.businessPermissionIdentity) {
      this.businessPermissionIdentity = identity
      this.businessPermissionRequestId += 1
      this.runtimeModuleRequestId += 1
      this.businessPermissionsReady = false
      this.runtimeModulesReady = false
      this.businessPermissionsError = ''
      this.runtimeModulesError = ''
      this.businessEntryVisibility = {}
      this.runtimeBusinessGroups = []
      this.workspaceMenuSections = {}
      this.closeMenuSection()
      this.workspaceNotices = []
      this.workspaceNoticesError = false
    }
    if (!this.isLoggedIn) {
      if (token) removeToken()
      // Tab 页面退出登录后不会销毁；主动失效旧请求并清空仍留在实例内的登录态数据。
      this.summaryRequestId += 1
      this.summaryLoading = false
      this.summary = { orders: 0, devices: 0, services: 0, tasks: 0, customers: 0 }
      this.runtimeBusinessGroups = []
      this.businessPermissionRequestId += 1
      this.businessEntryVisibility = {}
      this.businessPermissionsReady = false
      this.businessPermissionsLoading = false
      this.runtimeModuleRequestId += 1
      this.runtimeModulesReady = false
      this.runtimeModulesError = ''
      this.workspaceNotices = []
      this.workspaceNoticesError = false
      return
    }
    if (this.featureEnabled('business')) this.loadSummary()
    if (this.featureEnabled('dynamicModules')) this.loadRuntimeModules()
    this.loadBusinessEntryVisibility()
    if (typeof tenantRuntime.loadWorkspaceNotices === 'function') {
      this.loadWorkspaceNotices()
      this.workspaceNoticesTimer = setInterval(() => this.loadWorkspaceNotices(), 30000)
    }
  },
  onHide() { this.homeVisible = false; this.stopWorkspaceNotices(); this.closeMenuSection() },
  onUnload() { this.homeVisible = false; this.stopWorkspaceNotices(); this.closeMenuSection() },
  onResize() { this.closeMenuSection() },
  methods: {
    // 页面隐藏或身份切换后使旧请求失效，避免迟到的待办覆盖当前账号。
    stopWorkspaceNotices() {
      if (this.workspaceNoticesTimer) clearInterval(this.workspaceNoticesTimer)
      this.workspaceNoticesTimer = null
      this.workspaceNoticesRequestId += 1
      this.workspaceNoticesLoading = false
    },
    async loadWorkspaceNotices() {
      if (!this.isLoggedIn || this.workspaceNoticesLoading || typeof tenantRuntime.loadWorkspaceNotices !== 'function') return
      const requestId = ++this.workspaceNoticesRequestId
      const userId = String(this.currentUser.Id || '')
      this.workspaceNoticesLoading = true
      try {
        const notices = await tenantRuntime.loadWorkspaceNotices({ user: this.currentUser, callApiEngine, previousNotices: this.workspaceNotices })
        if (requestId !== this.workspaceNoticesRequestId || userId !== String((getUser() || {}).Id || '') || !getToken()) return
        this.workspaceNotices = Array.isArray(notices) ? notices : []
        this.workspaceNoticesError = Boolean(notices && notices.hasErrors)
      } catch (error) {
        if (requestId === this.workspaceNoticesRequestId) this.workspaceNoticesError = true
      } finally {
        if (requestId === this.workspaceNoticesRequestId) this.workspaceNoticesLoading = false
      }
    },
    openWorkspaceNotice(notice) {
      if (typeof tenantRuntime.openWorkspaceNotice === 'function' && tenantRuntime.openWorkspaceNotice({ notice, navigateTo: (options) => uni.navigateTo(options) })) return
      if (!notice.menuId) return
      uni.navigateTo({ url: `/pages/module/list?menuId=${encodeURIComponent(notice.menuId)}` })
    },
    featureEnabled(name) {
      return hasFeature(name)
    },
    isHomeEntryVisible(key) {
      if (!this.isLoggedIn) return true
      return this.businessEntryVisibility[key] === true
    },
    async loadBusinessEntryVisibility(refresh = false) {
      const requestId = ++this.businessPermissionRequestId
      this.businessPermissionsLoading = true
      this.businessPermissionsError = ''
      const entries = [...new Set(this.businessGroups.flatMap((group) =>
        (group.items || []).map((item) => item.key)
      ))]
      const sections = this.businessGroups.flatMap((group) => group.menuSections || [])
      let menuSections = {}
      const visibility = {}
      let failures = 0
      const checkEntry = async (key, forceRefresh = false) => {
        try {
          visibility[key] = await canOpenBusinessEntry(key, forceRefresh)
        } catch (error) {
          visibility[key] = false
          failures += 1
        }
      }
      if (sections.length) {
        try {
          menuSections = resolveWorkspaceMenuSections(await loadMenuTree(refresh), sections)
        } catch (error) {
          failures += 1
        }
      }
      if (requestId !== this.businessPermissionRequestId || !this.isLoggedIn) return
      // 先预热菜单树，再以最多四个并发检查入口，缩短首屏等待且不制造冷启动请求风暴。
      if (entries.length) await checkEntry(entries[0], refresh && !sections.length)
      let cursor = 1
      await Promise.all(Array.from({ length: Math.min(4, Math.max(0, entries.length - 1)) }, async () => {
        while (cursor < entries.length && requestId === this.businessPermissionRequestId) {
          await checkEntry(entries[cursor++])
        }
      }))
      if (requestId !== this.businessPermissionRequestId || !this.isLoggedIn) return
      this.businessEntryVisibility = visibility
      this.workspaceMenuSections = menuSections
      if (this.menuPopoverId && !menuSections[this.menuPopoverId]) this.closeMenuSection()
      this.businessPermissionsReady = true
      this.businessPermissionsLoading = false
      this.businessPermissionsError = failures ? '菜单权限加载失败' : ''
    },
    async loadBrand() {
      try {
        const config = await getSysConfig()
        if (config && config.SysLogo) this.logoUrl = getServerPath(config.SysLogo)
      } catch (e) {}
    },
    async loadSummary(refresh = false) {
      if (this.summaryLoading && !refresh) return
      const requestId = ++this.summaryRequestId
      this.summaryLoading = true
      try {
        const summary = await loadSummarySnapshot({ refresh })
        if (requestId === this.summaryRequestId) this.summary = summary
      } catch (e) {
        console.warn('[XJY Home] summary load failed:', e && e.message)
      } finally {
        if (requestId === this.summaryRequestId) this.summaryLoading = false
      }
    },
    compactNumber(value) {
      const number = Number(value || 0)
      if (number >= 10000) return `${(number / 10000).toFixed(number >= 100000 ? 0 : 1)}万`
      return String(number)
    },
    toggleMenuSection(menuId) {
      const wasOpen = this.menuPopoverId === menuId
      this.closeMenuSection()
      if (wasOpen || !this.workspaceMenuSections[menuId]) return

      const requestId = this.menuPopoverRequestId
      this.menuPopoverId = menuId
      const query = uni.createSelectorQuery().in(this)
      query.select(`#workspace-menu-${menuId}`).boundingClientRect()
      query.select('.home-page').boundingClientRect()
      query.select('.mci-tabbar-spacer').boundingClientRect()
      query.exec(([anchor, viewport, spacer] = []) => {
        if (requestId !== this.menuPopoverRequestId) return
        const itemCount = this.workspaceMenuSections[menuId]?.items.length
        this.menuPopoverLayout = positionWorkspaceMenu(anchor, viewport, spacer?.height || 0, itemCount)
        if (!this.menuPopoverLayout) this.closeMenuSection()
      })
    },
    closeMenuSection() {
      this.menuPopoverRequestId += 1
      this.menuPopoverLayout = null
      this.menuPopoverId = ''
    },
    dismissScrolledMenu() {
      if (this.menuPopoverId) this.closeMenuSection()
    },
    openMenuSectionItem(item) {
      this.closeMenuSection()
      openModuleEntry(item)
    },
    openModule(key) {
      const runtime = this.runtimeBusinessGroups.flatMap((group) => group.items || [])
        .find((item) => item.key === key)
      if (runtime) {
        openModuleEntry(runtime)
        return
      }
      openBusiness(key)
    },
    async loadRuntimeModules(refresh = false) {
      const requestId = ++this.runtimeModuleRequestId
      this.runtimeModulesError = ''
      try {
        const groups = await loadAccessibleModuleGroups(refresh)
        if (requestId !== this.runtimeModuleRequestId || !this.isLoggedIn) return
        this.runtimeBusinessGroups = groups
      } catch (error) {
        if (requestId !== this.runtimeModuleRequestId || !this.isLoggedIn) return
        this.runtimeBusinessGroups = []
        this.runtimeModulesError = '业务模块加载失败'
      } finally {
        if (requestId === this.runtimeModuleRequestId && this.isLoggedIn) this.runtimeModulesReady = true
      }
    },
    handleScan() {
      scanDevice()
    },
    goCatalog() {
      const url = getProfileRoute('catalog')
      if (url) uni.navigateTo({ url })
    },
    goMessages() {
      if (!this.messagesVisible) return
      uni.switchTab({ url: getProfileRoute('messages', '/pages/message/index') })
    },
    goLogin() {
      uni.navigateTo({ url: getProfileRoute('login', '/pages/login/index') })
    },
    async refreshAll() {
      this.dismissScrolledMenu()
      this.refreshing = true
      if (!this.isLoggedIn) {
        this.refreshing = false
        return
      }
      try {
        await Promise.all([
          this.featureEnabled('business') ? this.loadSummary(true) : Promise.resolve(),
          this.loadBrand(),
          this.featureEnabled('dynamicModules') ? this.loadRuntimeModules(true) : Promise.resolve(),
          this.loadBusinessEntryVisibility(true)
        ])
      } finally {
        this.refreshing = false
      }
    }
  }
}
</script>

<style lang="scss" scoped>
.workspace-notices { margin-bottom: 24rpx; }
.workspace-notices__heading { display: block; margin: 0 0 14rpx; color: var(--mci-text-primary, #18313d); font-size: 29rpx; font-weight: 600; }
.workspace-notices__grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14rpx; }
.workspace-notice:only-child { grid-column: 1 / -1; }
.workspace-notice {
  --notice-color: var(--mci-danger, #d9472b);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-width: 0;
  min-height: 128rpx;
  box-sizing: border-box;
  padding: 20rpx 14rpx;
  border-radius: 12rpx;
  background: var(--mci-surface, #fff);
  color: var(--mci-text-primary, #18313d);
  text-align: center;
}
.workspace-notice.workspace-notice--warning { --notice-color: var(--mci-warning-text, #ad5708); }
.workspace-notice__body { min-width: 0; max-width: 100%; }
.workspace-notice__title { display: block; max-width: 100%; font-size: 28rpx; font-weight: 600; line-height: 1.5; overflow-wrap: anywhere; }
.workspace-notice__metrics { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 4rpx 18rpx; max-width: 100%; margin-top: 8rpx; }
.workspace-notice__metric { display: flex; align-items: baseline; justify-content: center; gap: 6rpx; white-space: nowrap; }
.workspace-notice__value { color: var(--notice-color); font-size: 30rpx; font-weight: 700; line-height: 1.4; font-variant-numeric: tabular-nums; }
.workspace-notice__value--zero, .workspace-notice__label { color: var(--mci-text-secondary, #667981); }
.workspace-notice__label { font-size: 22rpx; line-height: 1.4; }
.workspace-notice__detail { display: block; max-width: 100%; margin-top: 8rpx; color: var(--mci-text-secondary, #667981); font-size: 22rpx; line-height: 1.5; overflow-wrap: anywhere; }
.workspace-notice--single {
  position: relative;
  flex-direction: row;
  gap: 18rpx;
  min-height: 124rpx;
  padding: 20rpx 24rpx;
  text-align: left;
}
.workspace-notice--single::before { content: ''; position: absolute; left: 0; top: 22rpx; bottom: 22rpx; width: 4rpx; border-radius: 2rpx; background: var(--notice-color); pointer-events: none; }
.workspace-notice__total { flex: 0 0 64rpx; display: flex; flex-direction: column; align-items: center; justify-content: center; color: var(--notice-color); text-align: center; }
.workspace-notice__count { font-size: 36rpx; line-height: 1.2; font-weight: 700; font-variant-numeric: tabular-nums; }
.workspace-notice__unit { margin-top: 4rpx; font-size: 20rpx; line-height: 1.4; }
.workspace-notice--single .workspace-notice__body { flex: 1; }
.workspace-notice--single .workspace-notice__detail { margin-top: 2rpx; }
.workspace-notice--single .workspace-notice__metrics { justify-content: flex-start; margin-top: 2rpx; }
.workspace-notice__arrow { flex-shrink: 0; color: var(--mci-text-secondary, #667981); font-size: 32rpx; line-height: 1; }
.home-page {
  height: 100vh;
  overflow: hidden;
  background: #f4f8fa;
  color: #18313d;
}

.home-header {
  position: relative;
  z-index: 2;
  min-height: 390rpx;
  overflow: hidden;
  color: #fff;
  background: #063b5c;
}

.header-water {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}

.header-shade {
  position: absolute;
  inset: 0;
  background:
    linear-gradient(105deg, rgba(3, 37, 58, 0.96) 0%, rgba(4, 57, 78, 0.82) 50%, rgba(6, 80, 101, 0.38) 100%),
    linear-gradient(180deg, rgba(1, 28, 44, 0.08), rgba(1, 28, 44, 0.40));
  pointer-events: none;
}

.topbar,
.welcome-row,
.metrics {
  position: relative;
  z-index: 1;
}

.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: var(--mci-nav-height, 44px);
  // 胶囊占位已包含安全间距，不再额外叠加右边距；品牌、按钮与胶囊保持同一行。
  padding: 0 max(28rpx, var(--mci-capsule-right, 0px)) 0 28rpx;
  column-gap: 20rpx;
}

.brand {
  flex: 1;
  display: flex;
  align-items: center;
  min-width: 0;
}

.brand-logo {
  flex: none;
  width: 74rpx;
  height: 74rpx;
  border: 3rpx solid rgba(255, 255, 255, 0.72);
  border-radius: 16rpx;
  box-shadow: 0 6rpx 18rpx rgba(2, 46, 78, 0.2);
}

.brand-copy {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
  margin-left: 16rpx;
}

.brand-name {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #fff;
  font-size: 34rpx;
  line-height: 42rpx;
  font-weight: 700;
}

.brand-subtitle {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  margin-top: 2rpx;
  color: rgba(255, 255, 255, 0.76);
  font-size: 22rpx;
}

.topbar-actions {
  flex: none;
  display: flex;
  gap: 14rpx;
}

.icon-button {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 64rpx;
  height: 64rpx;
  border: 1rpx solid rgba(255, 255, 255, 0.26);
  border-radius: 16rpx;
  background: rgba(255, 255, 255, 0.16);
  transition: transform 150ms ease;
}

.icon-button image {
  width: 34rpx;
  height: 34rpx;
  border-radius: 6rpx;
}

.icon-button--scan image {
  width: 46rpx;
  height: 46rpx;
}

.icon-button--pressed {
  transform: scale(0.92);
}

.welcome-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 22rpx 32rpx 16rpx;
}

.welcome-row > view:first-child {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.welcome-title {
  overflow: hidden;
  font-size: 32rpx;
  line-height: 44rpx;
  font-weight: 650;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.welcome-note {
  margin-top: 6rpx;
  color: rgba(255, 255, 255, 0.75);
  font-size: 23rpx;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.welcome-date {
  margin-top: 3rpx;
  color: rgba(255, 255, 255, 0.58);
  font-size: 21rpx;
}

.login-button {
  flex: 0 0 auto;
  min-width: 104rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 14rpx 24rpx;
  border: 1rpx solid rgba(255, 255, 255, 0.48);
  border-radius: 14rpx;
  text-align: center;
  font-size: 25rpx;
  line-height: 1;
}

.metrics {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  margin: 12rpx 24rpx 26rpx;
  border: 1rpx solid rgba(255, 255, 255, 0.2);
  border-radius: 16rpx;
  background: rgba(3, 63, 96, 0.18);
  backdrop-filter: blur(12rpx);
}

.metric {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  min-width: 0;
  padding: 18rpx 6rpx;
}

.metric + .metric::before {
  position: absolute;
  top: 20rpx;
  bottom: 20rpx;
  left: 0;
  width: 1rpx;
  background: rgba(255, 255, 255, 0.18);
  content: '';
}

.metric-value {
  max-width: 100%;
  overflow: hidden;
  font-size: 34rpx;
  line-height: 42rpx;
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.metric-label {
  max-width: 100%;
  margin-top: 4rpx;
  overflow: hidden;
  color: rgba(255, 255, 255, 0.74);
  font-size: 20rpx;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.metrics.is-loading .metric-value {
  opacity: 0.62;
}
.metric-skeleton { width: 58rpx; height: 34rpx; margin: 0 auto; border-radius: 6rpx; background: linear-gradient(90deg, rgba(255,255,255,.14) 25%, rgba(255,255,255,.38) 45%, rgba(255,255,255,.14) 65%); background-size: 300% 100%; animation: homeMetricShimmer 1.2s ease-in-out infinite; }
.metric-label-skeleton { width: 74rpx; height: 18rpx; margin: 10rpx auto 0; border-radius: 4rpx; background: rgba(255,255,255,.12); }
.home-skeleton { border-radius: 6rpx; background: linear-gradient(90deg, #e9f0f3 25%, #f8fafb 45%, #e9f0f3 65%); background-size: 300% 100%; animation: homeMetricShimmer 1.4s ease-in-out infinite; }
.home-skeleton--heading { width: 150rpx; height: 30rpx; }
.home-skeleton--subtitle { width: 250rpx; height: 18rpx; margin-top: 12rpx; }
.home-skeleton--icon { width: 64rpx; height: 64rpx; border-radius: 16rpx; margin: 10rpx 0 14rpx; }
.home-skeleton--name { width: 82rpx; height: 20rpx; }
.home-loading__section { animation: none; }
.home-loading__section .group-heading { padding-bottom: 22rpx; border-bottom: 1rpx solid #edf3f5; }
.home-permission-note { display: flex; justify-content: space-between; gap: 16rpx; margin-bottom: 20rpx; padding: 20rpx 24rpx; border-radius: 12rpx; background: #eaf4fa; color: #39758f; font-size: 24rpx; }
.home-empty { display: flex; flex-direction: column; align-items: center; padding: 64rpx 28rpx; border-radius: 16rpx; border: 1rpx solid #e5eef2; background: #fff; text-align: center; }
.home-empty__icon { display: flex; align-items: center; justify-content: center; width: 96rpx; height: 96rpx; margin-bottom: 24rpx; border-radius: 24rpx; background: #edf5f8; color: #548598; font-size: 48rpx; }
.home-empty__title { font-size: 30rpx; font-weight: 600; }
.home-empty__note { margin-top: 14rpx; color: #75909c; font-size: 24rpx; line-height: 36rpx; }
.home-empty__retry { margin-top: 32rpx; padding: 18rpx 36rpx; border-radius: 12rpx; background: linear-gradient(135deg, #0b86d4, #16aaa4); color: #fff; font-size: 26rpx; }
.home-empty__retry--pressed { opacity: .75; }
@media (prefers-reduced-motion: reduce) { .home-skeleton, .metric-skeleton { animation: none; } }
@keyframes homeMetricShimmer { from { background-position: 200% 0; } to { background-position: -200% 0; } }

.home-scroll {
  height: calc(100vh - 390rpx - var(--mci-safe-top));
}

.home-content {
  padding: 28rpx 24rpx 24rpx;
}

.section-heading,
.group-heading {
  display: flex;
  align-items: center;
}

.section-heading {
  justify-content: space-between;
  margin: 2rpx 4rpx 18rpx;
}

.section-heading > view:first-child,
.group-copy {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.section-title,
.group-title {
  font-size: 30rpx;
  line-height: 40rpx;
  font-weight: 650;
}

.section-subtitle,
.group-subtitle {
  margin-top: 3rpx;
  color: #75909c;
  font-size: 21rpx;
}

.text-action {
  padding: 12rpx 8rpx 12rpx 20rpx;
  color: #0b86d4;
  font-size: 24rpx;
}

.quick-grid,
.module-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
}

.quick-grid {
  padding: 16rpx 8rpx 12rpx;
  border: 1rpx solid #e5eef2;
  border-radius: 16rpx;
  background: #fff;
  box-shadow: 0 8rpx 24rpx rgba(17, 74, 101, 0.06);
}

.quick-item,
.module-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  min-width: 0;
  transition: transform 150ms ease, opacity 150ms ease;
}

.quick-item {
  min-height: 142rpx;
  padding: 12rpx 4rpx;
}

.quick-item--pressed,
.module-item--pressed {
  opacity: 0.7;
  transform: scale(0.94);
}

.quick-icon,
.module-icon {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
}

.quick-icon {
  width: 76rpx;
  height: 76rpx;
  border-radius: 16rpx;
}

.quick-icon image {
  width: 48rpx;
  height: 48rpx;
}

.quick-title,
.module-name {
  width: 100%;
  overflow: hidden;
  color: #284652;
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.quick-title {
  margin-top: 10rpx;
  font-size: 23rpx;
}

.quick-badge,
.module-badge {
  position: absolute;
  top: -10rpx;
  right: -16rpx;
  min-width: 28rpx;
  height: 28rpx;
  padding: 0 7rpx;
  border: 3rpx solid #fff;
  border-radius: 16rpx;
  background: #e94b2c;
  color: #fff;
  font-size: 17rpx;
  line-height: 28rpx;
  text-align: center;
}

.business-section {
  margin-top: 30rpx;
  padding: 24rpx 18rpx 14rpx;
  border: 1rpx solid #e5eef2;
  border-radius: 16rpx;
  background: #fff;
  box-shadow: 0 8rpx 24rpx rgba(17, 74, 101, 0.05);
  animation: sectionIn 420ms ease both;
}

.group-heading {
  padding: 0 8rpx 18rpx;
}

.group-mark {
  flex: 0 0 auto;
  width: 8rpx;
  height: 50rpx;
  margin-right: 16rpx;
  border-radius: 4rpx;
}

.module-grid {
  border-top: 1rpx solid #edf3f5;
}

.module-item {
  min-height: 136rpx;
  padding: 22rpx 4rpx 14rpx;
}

.module-icon {
  width: 66rpx;
  height: 66rpx;
}

.module-icon image {
  width: 58rpx;
  height: 58rpx;
}

.module-icon--scan image {
  width: 64rpx;
  height: 64rpx;
}

.module-name {
  margin-top: 8rpx;
  font-size: 22rpx;
}

.workspace-menu-layer,
.workspace-menu-layer__outside {
  position: fixed;
  inset: 0;
}

.workspace-menu-layer {
  z-index: 1002;
}

.workspace-menu-popover {
  position: fixed;
  color: var(--mci-text-primary, #18313d);
  background: var(--mci-surface, #fff);
  border-radius: 8px;
  box-shadow: 0 0 0 1px var(--mci-divider, #e5eef2), 0 8px 22px rgba(17, 74, 101, .16);
}

.workspace-menu-popover__pointer {
  position: absolute;
  top: -4px;
  width: 8px;
  height: 8px;
  background: inherit;
  border-top: 1px solid var(--mci-divider, #e5eef2);
  border-left: 1px solid var(--mci-divider, #e5eef2);
  transform: translateX(-50%) rotate(45deg);
}

.workspace-menu-popover--above .workspace-menu-popover__pointer {
  top: auto;
  bottom: -4px;
  transform: translateX(-50%) rotate(225deg);
}

.workspace-menu-popover__controls {
  display: flex;
  justify-content: flex-end;
}

.workspace-menu-popover__close,
.workspace-menu-popover__entry {
  margin: 0;
  padding: 0;
  color: inherit;
  border: 0;
  background: transparent;
  line-height: 1.35;
}

.workspace-menu-popover__close {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 100%;
  color: var(--mci-text-secondary, #667981);
  font-size: 18px;
  line-height: 1;
}

.workspace-menu-popover__entry {
  box-sizing: border-box;
  display: flex;
  justify-content: flex-start;
  align-items: flex-start;
  gap: 6px;
  width: 100%;
  padding: 0 7px;
  border-radius: 6px;
  font-size: 13px;
  line-height: 17px;
  text-align: left;
}

.workspace-menu-popover__close::after,
.workspace-menu-popover__entry::after {
  border: 0;
}

.workspace-menu-popover__items {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  padding: 0 4px;
}

.workspace-menu-popover__items--single {
  grid-template-columns: minmax(0, 1fr);
}

.workspace-menu-popover__entry-label {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.workspace-menu-popover__entry-arrow {
  flex: none;
  color: var(--mci-text-secondary, #667981);
  font-size: 16px;
}

.workspace-menu-popover__entry--pressed {
  background: var(--mci-color-primary-soft, #edf5f8);
}

.service-promise {
  display: flex;
  flex-direction: column;
  align-items: center;
  margin: 38rpx 8rpx 0;
  padding: 28rpx 24rpx;
  border-top: 1rpx solid #dce8ed;
}

.promise-line {
  width: 100rpx;
  height: 5rpx;
  border-radius: 3rpx;
  background: linear-gradient(90deg, #e94b2c, #0b86d4, #1f9d72);
}

.promise-title {
  margin-top: 16rpx;
  color: #365866;
  font-size: 25rpx;
  font-weight: 600;
}

.promise-text {
  margin-top: 8rpx;
  color: #8aa0aa;
  font-size: 20rpx;
  line-height: 32rpx;
  text-align: center;
}

@keyframes sectionIn {
  from { opacity: 0; transform: translateY(18rpx); }
  to { opacity: 1; transform: translateY(0); }
}
</style>
