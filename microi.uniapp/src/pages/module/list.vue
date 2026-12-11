<template>
  <view class="module-list" :style="mciTokenStyle">
    <view class="module-header mci-safe-top">
      <view class="module-nav mci-safe-nav-row">
        <view class="module-nav__button" hover-class="module-nav__button--pressed" @tap="goBack"><text>‹</text></view>
        <text class="module-nav__title">{{ moduleTitle || '业务列表' }}</text>
        <view class="module-nav__button module-nav__button--placeholder" aria-hidden="true"></view>
      </view>
      <view class="search-row" :class="{ 'search-row--filtered': filterFields.length }">
        <view class="search-input-wrap">
          <input v-model="keyword" class="search-input" confirm-type="search" :placeholder="`搜索${moduleTitle || '业务数据'}`" @input="scheduleSearch" @confirm="search" />
          <view v-if="keyword" class="search-clear" hover-class="search-clear--pressed" @tap.stop="clearKeyword"><text>×</text></view>
        </view>
        <view v-if="filterFields.length" class="filter-button" :class="{ active: activeFilterCount }"
          role="button" aria-label="筛选" hover-class="filter-button--pressed" @tap="filterVisible = true">
          <view class="filter-button__icon" aria-hidden="true"><view /><view /><view /></view>
          <text>筛选</text><text v-if="activeFilterCount" class="filter-button__count">{{ activeFilterCount }}</text>
        </view>
        <view class="search-button" @tap="resetSearch">重置</view>
      </view>
      <scroll-view class="period-scroll" scroll-x :show-scrollbar="false">
        <view class="period-row">
          <view v-for="item in periods" :key="item.value" class="period-item"
            :class="{ active: period === item.value }" @tap="changePeriod(item.value)">
            <text>{{ item.label }}</text>
            <text>{{ periodCounts[item.value] ?? '·' }}</text>
          </view>
        </view>
      </scroll-view>
      <scroll-view v-if="statusOptions.length" class="status-scroll" scroll-x :show-scrollbar="false">
        <view class="status-row">
          <view class="status-item" :class="{ active: !status }" @tap="changeStatus('')">全部状态</view>
          <view v-for="item in statusOptions" :key="String(item)" class="status-item"
            :class="{ active: String(status) === String(item) }" @tap="changeStatus(item)">{{ optionLabel(config.statusField, item) }}</view>
        </view>
      </scroll-view>
    </view>

    <view v-if="config.table" class="summary-strip" :class="{ 'summary-strip--compact': !hasSummaryIcon }">
      <view><text>{{ loading && pageIndex === 1 ? '--' : count }}{{ hasSummaryIcon ? '' : '条' }}</text><text>{{ periodLabel }}记录</text></view>
      <view v-if="config.statisticsField"><text>{{ statisticsValue }}</text><text>{{ config.statisticsLabel }}</text></view>
      <image v-if="hasSummaryIcon" :src="config.icon" mode="aspectFit" />
    </view>

    <scroll-view class="data-scroll" scroll-y refresher-enabled :refresher-triggered="refreshing"
      @refresherrefresh="refresh" @scrolltolower="loadMore">
      <mci-skeleton v-if="loading && !rows.length" type="list" :rows="5" />
      <view v-else-if="error && !rows.length" class="state-panel">
        <text class="state-panel__title">列表加载失败</text>
        <text class="state-panel__text">{{ error }}</text>
        <view class="mci-btn" @tap="loadData(true, true)">重新加载</view>
      </view>
      <view v-else-if="rows.length" class="card-list">
        <view v-for="(row, index) in rows" :key="row.Id || index" class="data-card"
          hover-class="data-card--pressed" @tap="openDetail(row)">
          <view class="data-card__head">
            <view><text class="data-card__index">{{ index + 1 }}</text><text class="data-card__title">{{ titleValue(row) }}</text></view>
            <text v-if="statusValue(row)" class="status-chip">{{ statusValue(row) }}</text>
          </view>
          <view v-if="tagValues(row).length" class="tag-row">
            <text v-for="tag in tagValues(row)" :key="tag">{{ tag }}</text>
          </view>
          <view class="field-list">
            <view v-for="line in cardLines(row)" :key="line.field" class="field-row">
              <text>{{ line.label }}</text>
              <view v-if="line.contactPhone" class="mci-card-contact"><text>{{ line.value }}</text><mci-detail-contact-phone :contact="line.contactPhone" compact @dial="callPhone" /></view>
              <text v-else>{{ line.value }}</text>
            </view>
          </view>
          <view class="data-card__foot">
            <text>{{ cardBottomText(row) }}</text>
            <view v-if="rowActions(row).length" class="data-card__links">
              <view v-if="rowActions(row).length" class="data-card__more" hover-class="data-card__more--pressed"
                @tap.stop="openActionMenu(row)">
                <view class="more-icon" aria-hidden="true"><view></view><view></view><view></view></view>
                <text>更多</text>
              </view>
            </view>
          </view>
        </view>
        <mci-skeleton v-if="loading" type="list" :rows="1" compact />
        <view v-else-if="error" class="load-state" @tap="loadData(false, true)">{{ error }}，点击重试</view>
        <view v-else class="load-state">{{ finished ? `已加载全部 ${count} 条` : '继续上拉加载' }}</view>
      </view>
      <view v-else-if="!loading" class="state-panel">
        <text class="state-panel__title">暂无{{ config.title || '' }}数据</text>
        <text class="state-panel__text">{{ canAddRecord ? '可调整搜索条件，或使用右下角新增' : '可调整搜索条件后重试' }}</text>
      </view>
      <view v-if="canAddRecord && rows.length" class="floating-add-space" aria-hidden="true"></view>
    </scroll-view>
    <mci-list-add v-if="canAddRecord" @add="openAdd" />
    <mci-filter-sheet :visible="filterVisible" :fields="filterFields" :values="appliedFilterValues"
      :title="moduleTitle" :menu-id="config.menuId || ''" :module-engine-key="config.key || ''"
      @close="filterVisible = false" @apply="applyAdvancedFilters" />
    <mci-ai-launcher />
  </view>
</template>

<script>
import { buildFriendShare, buildTimelineShare } from '@/utils/share.js'
import { themeMixin } from '@/utils/theme.js'
import { getUser } from '@/utils/request.js'
import {
  formatDateTime,
  formatMoney,
  loadModulePeriodCounts,
  loadModuleRows,
  openForm,
  PERIOD_OPTIONS,
  statisticsFieldValue
} from '@/platform/business-runtime.js'
import { fieldDisplayValue } from '@/platform/native-form.js'
import { composeCardPhoneLines } from '@/platform/card-contact-phone.mjs'
import MciDetailContactPhone from '@/components/mci-detail-contact-phone/mci-detail-contact-phone.vue'
import MciFilterSheet from '@/components/mci-filter-sheet/mci-filter-sheet.vue'
import MciListAdd from '@/components/mci-list-add/mci-list-add.vue'
import { buildListFilterWhere, hasListFilterValue } from '@/platform/list-filter-fields.mjs'
import { readModuleListEntry } from '@/platform/module-navigation.mjs'
import { loadModuleDefinition } from '@/platform/module-registry.js'
import { compileListConfig, loadModuleViewManifest } from '@/platform/view-manifest.js'
import { executeViewAction, isActionVisible } from '@/platform/view-actions.js'
import { appendStandardDeleteAction } from '@/platform/module-delete.js'
import { canAddMenuRecord } from '@/platform/menu-permission.js'
import { showRowActionSheet } from '@/platform/row-action-sheet.js'
import { listReturnMixin } from '@/platform/list-return.js'
import { collectModuleActions } from '@/platform/view-schema-core.mjs'

export default {
  components: { MciDetailContactPhone, MciFilterSheet, MciListAdd },
  onShareAppMessage() { return buildFriendShare(this, 'pages/module/list') },
  onShareTimeline() { return buildTimelineShare(this, 'pages/module/list') },
  mixins: [themeMixin, listReturnMixin],
  data() {
    return {
      menuId: '',
      entryTitle: '',
      baseConfig: {},
      config: {},
      currentUser: {},
      keyword: '',
      period: 'all',
      periods: PERIOD_OPTIONS.filter((item) => item.value !== 'custom'),
      periodCounts: {},
      status: '',
      filterVisible: false,
      appliedFilterValues: {},
      rows: [],
      count: 0,
      dataAppend: {},
      pageIndex: 1,
      loading: true,
      refreshing: false,
      finished: false,
      error: '',
      requestId: 0,
      actionRunning: false,
      viewManifest: null,
      searchTimer: null
    }
  },
  computed: {
    moduleTitle() {
      return this.config.title || this.entryTitle
    },
    canAddRecord() {
      return Boolean(this.config.table && this.config.menuId && canAddMenuRecord(this.config.menuId, this.currentUser))
    },
    hasSummaryIcon() {
      return Boolean(this.config.icon && this.config.icon !== '/static/microi-blue-256.png')
    },
    periodLabel() {
      return this.periods.find((item) => item.value === this.period)?.label || '全部'
    },
    statusOptions() {
      return this.config.statusOptions || []
    },
    filterFields() {
      return this.config.filterFields || []
    },
    activeFilterCount() {
      return this.filterFields.filter((field) => hasListFilterValue(this.appliedFilterValues[field.key])).length
    },
    statisticsValue() {
      const value = statisticsFieldValue(this.dataAppend, this.config.statisticsField, 0)
      return formatMoney(value)
    }
  },
  onLoad(options) {
    const entry = readModuleListEntry(options)
    this.menuId = entry.menuId
    this.entryTitle = entry.title
    this.initialize()
  },
  onShow() {
    this.currentUser = getUser() || {}
  },
  onUnload() {
    clearTimeout(this.searchTimer)
    this.requestId += 1
  },
  methods: {
    async initialize(refresh = false) {
      this.loading = true
      this.error = ''
      try {
        this.baseConfig = await loadModuleDefinition(this.menuId, refresh)
        this.config = { ...this.baseConfig }
        await this.loadView(refresh)
        await this.loadData(true, refresh)
      } catch (error) {
        this.error = error.message || '模块加载失败'
        this.loading = false
      }
    },
    async loadView(refresh = false) {
      let manifest = await loadModuleViewManifest(this.baseConfig, {
        scene: 'Card',
        device: 'Mobile',
        user: getUser() || {},
        refresh
      })
      if (!manifest) {
        manifest = await loadModuleViewManifest(this.baseConfig, {
          scene: 'List',
          device: 'Mobile',
          user: getUser() || {},
          refresh
        })
      }
      const dynamic = compileListConfig(manifest, this.baseConfig.definition?.fields || [])
      if (!dynamic) return
      this.viewManifest = manifest
      const merged = { ...this.baseConfig }
      merged.phoneBindings = dynamic.phoneBindings || []
      if (!merged.hasConfiguredMobileFields && dynamic.lines?.length) merged.lines = dynamic.lines
      if (!merged.hasConfiguredMobileFields && dynamic.bottomFields?.length) merged.bottomFields = dynamic.bottomFields
      if (dynamic.tagsFromViewSchema) merged.tagFields = dynamic.tagFields || []
      ;['titleField', 'statusField', 'summaryField', 'imageField', 'periodField',
        'statisticsField', 'statisticsLabel', 'statisticsFormat'].forEach((name) => {
        if (name === 'titleField' && merged.hasConfiguredMobileFields) return
        if (merged.hasConfiguredCardFields && ['summaryField', 'imageField'].includes(name)) return
        if (dynamic[name] !== undefined && dynamic[name] !== null && dynamic[name] !== '') merged[name] = dynamic[name]
      })
      if (dynamic.statusFromViewSchema) {
        merged.statusField = dynamic.statusField || ''
        merged.statusOptions = dynamic.statusOptions || []
      }
      merged.selectFields = [...new Set([
        ...(merged.selectFields || []),
        ...(dynamic.requiredFields || [])
      ].filter(Boolean))]
      if (dynamic.actionSchema && dynamic.actionSchema.length) merged.actionSchema = dynamic.actionSchema
      this.config = merged
    },
    async loadData(reset = false, refresh = false) {
      if (this.loading && !reset && this.rows.length) return
      if (!reset && this.finished) return
      const requestId = ++this.requestId
      if (reset) {
        this.pageIndex = 1
        this.finished = false
        this.periodCounts = {}
      }
      this.loading = true
      this.error = ''
      try {
        const filters = {
          keyword: this.keyword.trim(),
          status: this.status,
          extraWhere: buildListFilterWhere(this.config.filterFields, this.appliedFilterValues, this.currentUser),
          refresh
        }
        const period = this.period
        const result = await loadModuleRows(this.config, {
          ...filters,
          pageIndex: this.pageIndex,
          period
        })
        if (requestId !== this.requestId) return
        this.rows = reset ? result.rows : [...this.rows, ...result.rows]
        this.count = result.count
        this.dataAppend = result.append
        this.finished = this.rows.length >= result.count || result.rows.length < this.config.pageSize
        if (!this.finished) this.pageIndex += 1
        if (reset) {
          const knownCounts = { [period]: result.count }
          this.periodCounts = knownCounts
          loadModulePeriodCounts(this.config, filters, {
            knownCounts,
            isCurrent: () => requestId === this.requestId
          }).then((counts) => {
            if (requestId === this.requestId) this.periodCounts = counts
          }).catch(() => {})
        }
      } catch (error) {
        if (requestId === this.requestId) this.error = error.message || '数据加载失败'
      } finally {
        if (requestId === this.requestId) {
          this.loading = false
          this.refreshing = false
        }
      }
    },
    search() {
      clearTimeout(this.searchTimer)
      this.loadData(true, true)
    },
    // zhy：动态模块列表输入关键词后自动防抖检索。
    scheduleSearch() {
      clearTimeout(this.searchTimer)
      this.searchTimer = setTimeout(() => this.loadData(true, true), 350)
    },
    applyAdvancedFilters(values) {
      clearTimeout(this.searchTimer)
      this.appliedFilterValues = values
      this.filterVisible = false
      return this.loadData(true, true)
    },
    resetSearch() {
      clearTimeout(this.searchTimer)
      this.keyword = ''
      this.period = 'all'
      this.status = ''
      this.appliedFilterValues = {}
      this.filterVisible = false
      return this.loadData(true, true)
    },
    // zhy：动态模块列表搜索支持一键清空并立即刷新。
    clearKeyword() {
      if (!this.keyword) return
      clearTimeout(this.searchTimer)
      this.keyword = ''
      this.loadData(true, true)
    },
    changePeriod(value) {
      if (this.period === value) return
      this.period = value
      this.loadData(true, true)
    },
    changeStatus(value) {
      this.status = value
      this.loadData(true, true)
    },
    async refresh() {
      this.refreshing = true
      await this.initialize(true)
      this.refreshing = false
    },
    loadMore() { this.loadData(false) },
    field(name) {
      return (this.config.definition?.fields || []).find((field) => field.Name === name)
    },
    optionLabel(fieldName, value) {
      const field = this.field(fieldName)
      if (!field) return String(value ?? '')
      return fieldDisplayValue(field, value)
    },
    titleValue(row) {
      return this.optionLabel(this.config.titleField, row[this.config.titleField]) || `记录 ${String(row.Id || '').slice(-6)}`
    },
    statusValue(row) {
      const value = this.config.statusField ? this.optionLabel(this.config.statusField, row[this.config.statusField]) : ''
      return value === '-' ? '' : value
    },
    tagValues(row) {
      return (this.config.tagFields || []).map((name) => this.optionLabel(name, row[name])).filter((value) => value && value !== '-').slice(0, 3)
    },
    visibleLines(row) {
      return (this.config.lines || []).filter((line) => row[line.field] !== undefined && row[line.field] !== null && row[line.field] !== '')
    },
    displayLine(row, line) {
      const field = this.field(line.field)
      return field ? fieldDisplayValue(field, row[line.field]) : String(row[line.field] ?? '-')
    },
    cardLines(row) {
      const lines = this.visibleLines(row).map(line => ({ ...line, value: this.displayLine(row, line) }))
      return composeCardPhoneLines(lines, this.config.phoneBindings || [], row, this.config.definition?.fields || [])
    },
    callPhone(phone) { uni.makePhoneCall({ phoneNumber: phone }) },
    cardBottomText(row) {
      const values = (this.config.bottomFields || []).map((item) => {
        const descriptor = typeof item === 'string' ? { field: item } : item
        return this.optionLabel(descriptor.field, row[descriptor.field])
      }).filter((value) => value && value !== '-')
      return values.length
        ? values.join(' · ')
        : (this.config.hasConfiguredMobileFields ? '' : this.formatTime(row.CreateTime || row.UpdateTime))
    },
    formatTime(value) { return formatDateTime(value) },
    rowActions(row) {
      const actions = collectModuleActions(this.baseConfig.menu, 'Card', this.config.actionSchema || [])
        .filter((action) => isActionVisible(action, row))
      return appendStandardDeleteAction(actions, {
        row,
        user: getUser() || {},
        menuId: this.config.menuId || this.menuId,
        tableName: this.config.table,
        moduleEngineKey: this.config.key,
        title: this.titleValue(row)
      })
    },
    openActionMenu(row) {
      const actions = this.rowActions(row)
      if (!actions.length) return
      showRowActionSheet(actions, (action) => this.runAction(action, row))
    },
    async runAction(action, row) {
      if (this.actionRunning) return
      this.actionRunning = true
      try {
        await executeViewAction(action, {
          form: row,
          user: getUser() || {},
          menu: this.baseConfig.menu || {},
          tableName: this.config.table,
          refresh: () => this.loadData(true, true)
        })
      } finally {
        this.actionRunning = false
      }
    },
    openDetail(row) {
      if (!row.Id) return
      this.mciNavigateToDetail(`/pages/module/detail?menuId=${encodeURIComponent(this.menuId)}&id=${encodeURIComponent(row.Id)}`)
    },
    openAdd() {
      this.currentUser = getUser() || {}
      if (!this.canAddRecord) {
        uni.showToast({ title: '当前账号没有新增权限', icon: 'none' })
        return
      }
      this.mciMarkDetailReturn()
      openForm({
        table: this.config.table,
        mode: 'Add',
        title: `新增${this.config.title.trim()}`,
        menuId: this.config.menuId,
        menuAliases: this.config.menuAliases
      })
    },
    shouldMciRefreshForDataChange(event = {}) {
      const changedTable = String(event.table || '').trim().toLowerCase()
      const listTable = String(this.config.table || '').trim().toLowerCase()
      return !changedTable || !listTable || changedTable === listTable
    },
    async onMciListDataChanged() {
      await this.loadView(true)
      await this.loadData(true, true)
    },
    goBack() {
      uni.navigateBack({ fail: () => uni.switchTab({ url: '/pages/workspace/index' }) })
    }
  }
}
</script>

<style scoped>
.module-list { height: 100vh; display: flex; flex-direction: column; overflow: hidden; color: #18313d; background: #f4f8fa; }
.module-header { position: relative; z-index: 3; background: #fff; box-shadow: 0 4rpx 16rpx rgba(20, 74, 99, .06); }
.module-nav { min-height: 88rpx; display: grid; grid-template-columns: 72rpx minmax(0, 1fr) 72rpx; align-items: center; padding: 0 calc(20rpx + var(--mci-capsule-right)) 0 20rpx; }
.module-nav__button { width: 64rpx; height: 64rpx; display: flex; align-items: center; justify-content: center; border-radius: 50%; color: #214958; font-size: 42rpx; }
.module-nav__button--pressed { background: #edf5f8; }
.module-nav__title { overflow: hidden; text-align: center; text-overflow: ellipsis; white-space: nowrap; font-size: 31rpx; font-weight: 750; }
.search-row { display: grid; grid-template-columns: minmax(0, 1fr) 108rpx; gap: 12rpx; padding: 12rpx 22rpx 16rpx; }
.search-row--filtered { grid-template-columns: minmax(0, 1fr) auto 84rpx; }
.search-input-wrap { position: relative; min-width: 0; }
.search-input { box-sizing: border-box; width: 100%; height: 76rpx; padding: 0 68rpx 0 22rpx; border: 1px solid #dce7eb; border-radius: 8px; background: #f6f9fa; font-size: 25rpx; }
.search-clear { position: absolute; top: 50%; right: 16rpx; display: flex; align-items: center; justify-content: center; width: 38rpx; height: 38rpx; border-radius: 50%; color: #fff; background: #a9b7bd; font-size: 28rpx; transform: translateY(-50%); }
.search-clear--pressed { opacity: .68; }
.filter-button { min-width: 88rpx; height: 76rpx; display: flex; align-items: center; justify-content: center; gap: 6rpx; color: var(--mci-text-secondary); font-size: 24rpx; }
.filter-button.active { color: var(--mci-color-primary); font-weight: 700; }
.filter-button--pressed { opacity: .68; }
.filter-button__icon { display: flex; flex-direction: column; gap: 4rpx; }
.filter-button__icon view { width: 22rpx; height: 3rpx; border-radius: 2rpx; background: currentColor; }
.filter-button__icon view:nth-child(2) { width: 15rpx; }
.filter-button__icon view:nth-child(3) { width: 8rpx; }
.filter-button__count { min-width: 28rpx; padding: 0 5rpx; border-radius: 14rpx; color: var(--mci-text-on-primary); background: var(--mci-color-brand); text-align: center; font-size: 18rpx; line-height: 28rpx; }
.search-button { display: flex; align-items: center; justify-content: center; color: #087da8; font-size: 26rpx; font-weight: 700; }
.period-scroll, .status-scroll { width: 100%; white-space: nowrap; }
.period-row, .status-row { display: inline-flex; min-width: 100%; padding: 0 22rpx 14rpx; box-sizing: border-box; }
.period-item { min-width: 112rpx; height: 76rpx; display: flex; flex-direction: column; align-items: center; justify-content: center; border: 1px solid #dfe8eb; color: #71858d; background: #fff; font-size: 23rpx; }
.period-item:first-child { border-radius: 8px 0 0 8px; }
.period-item:last-child { border-radius: 0 8px 8px 0; }
.period-item text:last-child { margin-top: 2rpx; font-size: 19rpx; }
.period-item.active { border-color: #e54625; color: #fff; background: #e54625; }
.status-row { gap: 12rpx; }
.status-item { height: 64rpx; display: flex; align-items: center; padding: 0 24rpx; border: 1px solid #dfe8eb; border-radius: 8px; color: #637880; background: #fff; font-size: 23rpx; }
.status-item.active { border-color: #087da8; color: #087da8; background: #edf8fb; }
.module-header, .summary-strip { flex: 0 0 auto; }
.summary-strip { margin: 18rpx 22rpx; min-height: 142rpx; display: flex; align-items: center; gap: 38rpx; padding: 20rpx 28rpx; border-radius: 8px; color: #fff; background: linear-gradient(120deg, #087fbd, #18aa9d); box-shadow: 0 10rpx 28rpx rgba(8, 127, 189, .15); }
.summary-strip > view { display: flex; flex-direction: column; gap: 4rpx; }
.summary-strip > view text:first-child { font-size: 39rpx; font-weight: 800; }
.summary-strip > view text:last-child { opacity: .82; font-size: 22rpx; }
.summary-strip image { width: 70rpx; height: 70rpx; margin-left: auto; opacity: .86; }
.summary-strip--compact { min-height: 0; gap: 16rpx; padding: 16rpx; }
.summary-strip--compact > view { flex: 1; min-width: 0; align-items: center; justify-content: center; padding: 16rpx 10rpx; border: 1rpx solid rgba(255, 255, 255, .22); border-radius: 10rpx; background: rgba(255, 255, 255, .12); }
.summary-strip--compact > view text:first-child { font-size: 30rpx; }
.summary-strip--compact > view text:last-child { font-size: 20rpx; }
.data-scroll { flex: 1 1 auto; min-height: 0; height: auto; }
.card-list { padding: 0 22rpx calc(40rpx + var(--mci-safe-bottom)); }
.data-card { margin-bottom: 18rpx; overflow: hidden; border: 1px solid #e1eaed; border-radius: 8px; background: #fff; box-shadow: 0 6rpx 18rpx rgba(21, 66, 83, .05); transition: transform .16s ease; }
.data-card--pressed { transform: scale(.99); }
.data-card__head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16rpx; padding: 22rpx 24rpx 16rpx; }
.data-card__head > view { min-width: 0; display: flex; align-items: center; gap: 12rpx; }
.data-card__index { flex: 0 0 auto; width: 42rpx; height: 42rpx; display: flex; align-items: center; justify-content: center; border-radius: 50%; color: #087da8; background: #edf8fb; font-size: 20rpx; }
.data-card__title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #17313b; font-size: 29rpx; font-weight: 750; }
.status-chip { flex: 0 0 auto; padding: 8rpx 14rpx; border-radius: 6px; color: #267a5c; background: #eef9f4; font-size: 21rpx; }
.tag-row { display: flex; flex-wrap: wrap; gap: 8rpx; padding: 0 24rpx 14rpx; }
.tag-row text { padding: 5rpx 11rpx; border-radius: 5px; color: #647880; background: #f3f6f7; font-size: 20rpx; }
.field-list { margin: 0 24rpx; padding: 16rpx 0; border-top: 1px solid #edf2f4; }
.field-row { display: grid; grid-template-columns: 150rpx minmax(0, 1fr); gap: 18rpx; padding: 8rpx 0; font-size: 24rpx; line-height: 1.55; }
.field-row > text:first-child { color: #85979e; }
.field-row > text:last-child { color: #334f59; overflow-wrap: anywhere; }
.mci-card-contact { display: flex; align-items: center; flex-wrap: wrap; gap: 12rpx; min-width: 0; color: #334f59; }
.mci-card-contact > text { overflow-wrap: anywhere; }
.data-card__foot, .data-card__links, .data-card__more, .more-icon { display: flex; align-items: center; }
.data-card__foot { justify-content: space-between; gap: 16rpx; min-height: 64rpx; padding: 8rpx 16rpx 8rpx 24rpx; border-top: 1px solid #edf2f4; color: #98a7ac; font-size: 21rpx; }
.data-card__links { flex: 0 0 auto; gap: 8rpx; }
.data-card__more { min-width: 102rpx; height: 64rpx; justify-content: center; gap: 8rpx; border-radius: 8px; color: #526d78; }
.data-card__more--pressed { background: #edf5f8; }
.more-icon { gap: 4rpx; }
.more-icon > view { width: 6rpx; height: 6rpx; border-radius: 50%; background: currentColor; }
.load-state { padding: 28rpx; color: #8a9ba1; font-size: 22rpx; text-align: center; }
.state-panel { min-height: 45vh; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14rpx; padding: 40rpx; text-align: center; }
.state-panel__title { font-size: 30rpx; font-weight: 750; }
.state-panel__text { color: #7f9198; font-size: 23rpx; }
.state-panel .mci-btn { min-width: 220rpx; margin-top: 10rpx; }
.floating-add-space { height: 108rpx; }
@media (prefers-reduced-motion: reduce) { .data-card { transition: none; } }
</style>
