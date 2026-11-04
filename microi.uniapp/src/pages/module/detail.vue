<template>
  <mci-page-shell class="module-detail" :style="mciTokenStyle" :title="pageTitle" :subtitle="config.description || ''" @back="goBack">
    <mci-skeleton v-if="loading" type="detail" :rows="8" />
    <view v-else-if="error" class="state-panel">
      <text class="state-panel__title">详情加载失败</text>
      <text class="state-panel__text">{{ error }}</text>
      <view class="mci-btn" @tap="loadDetail(true)">重新加载</view>
    </view>
    <view v-else class="detail-content">
      <view class="entity-hero">
        <image v-if="heroBackground" class="entity-hero__background" :src="heroBackground" mode="aspectFill" />
        <view class="entity-hero__shade"></view>
        <view class="entity-hero__main">
          <image class="entity-hero__icon" :src="heroImage" mode="aspectFit" />
          <view class="entity-hero__copy">
            <text class="entity-hero__title">{{ heroTitle }}</text>
            <text v-if="heroMeta" class="entity-hero__meta">{{ heroMeta }}</text>
          </view>
          <text v-if="heroStatus" class="entity-hero__status">{{ heroStatus }}</text>
        </view>
        <view v-if="metrics.length" class="metric-strip" :style="{ gridTemplateColumns: `repeat(${Math.min(metrics.length, 3)}, minmax(0, 1fr))` }">
          <view v-for="metric in metrics" :key="metric.key">
            <text>{{ metric.value }}</text><text>{{ metric.label }}</text>
          </view>
        </view>
      </view>

      <mci-related-tabs v-if="formTabs.length > 1" :items="formTabs" :active-key="activeFormTabKey"
        @select="selectFormTab" />

      <view v-for="(group, index) in groups" :key="group.key || group.name + index"
        class="detail-section mci-fade-up"
        :class="{ 'detail-section--ungrouped': group.source === 'Ungrouped' }"
        :style="{ animationDelay: `${Math.min(index, 6) * 45}ms` }">
        <view v-if="group.source === 'CollapseGroup'" class="detail-section__header" @tap="toggleGroup(group, index)">
          <view>
            <text class="detail-section__bar"></text>
            <view class="detail-section__copy">
              <text>{{ group.name }}</text>
              <text v-if="group.description">{{ group.description }}</text>
            </view>
            <text v-if="group.showFieldCount !== false">{{ group.fields.length }} 项</text>
          </view>
          <text>{{ expanded[index] ? '⌃' : '⌄' }}</text>
        </view>
        <view v-if="group.source === 'Ungrouped' || expanded[index]" class="detail-section__body">
          <view v-if="group.selectorTabs.length" class="detail-section__selector-grid">
            <mci-table-selector v-for="relatedTab in group.selectorTabs" :key="relatedTab.key"
              :field="relatedTab.field" :parent-table="config.table" :parent-id="rowId"
              :parent-form="row" :parent-menu-id="config.menuId" readonly compact />
          </view>
          <view v-for="field in group.fields" :key="field.Id || field.Name" class="detail-field" :class="{ 'detail-field--stacked': isTimelineField(field) }">
            <text class="detail-field__label">{{ field.Label || field.Name }}</text>
            <view class="detail-field__value">
              <mci-native-field :model-value="row[field.Name]" :field="field" readonly :table-name="config.table" :form-data="row" :menu-id="config.menuId" />
            </view>
          </view>
          <mci-business-related-list
            v-for="relatedTab in group.relatedTabs"
            :key="relatedTab.key"
            class="detail-section__related-preview"
            :field="relatedTab.field"
            :parent-id="rowId"
            :parent-form="row"
            :parent-menu-id="config.menuId"
            :parent-table-id="config.definition && config.definition.table ? config.definition.table.Id : ''"
            parent-mode="View"
            display-mode="preview"
            :preview-limit="2"
          />
        </view>
      </view>
      <view v-for="relatedTab in standaloneRelatedTabs" :key="relatedTab.key" class="related-tab-panel">
        <mci-business-related-list v-if="relatedTab.type === 'child'" :field="relatedTab.field"
          :parent-id="rowId" :parent-form="row" :parent-menu-id="config.menuId"
          :parent-table-id="config.definition && config.definition.table ? config.definition.table.Id : ''"
          parent-mode="View" :display-mode="standaloneListMode ? 'full' : 'preview'"
          :show-preview-header="!standaloneListMode" :preview-limit="2" />
        <mci-join-form v-else-if="relatedTab.type === 'join'" :field="relatedTab.field"
          :parent-form="row" parent-mode="View" readonly />
        <mci-table-selector v-else-if="relatedTab.type === 'openTable'" :field="relatedTab.field"
          :parent-table="config.table" :parent-id="rowId" :parent-form="row" readonly />
        <mci-related-table v-else-if="relatedTab.type === 'joinTable'" :field="relatedTab.field"
          :parent-form="row" />
      </view>
      <view class="detail-bottom-space"></view>
    </view>
    <view v-if="!loading && !error && row.Id" class="detail-action-bar">
      <button class="edit-command" :class="{ 'edit-command--secondary': actions.length }" :disabled="actionRunning" hover-class="edit-command--pressed" @tap="openEdit"><view class="command-icon command-icon--edit"></view>编辑</button>
      <button v-if="actions.length" class="edit-command" :disabled="actionRunning" :loading="actionRunning" hover-class="edit-command--pressed" @tap="runAction(actions[0])">
        <view v-if="!actionRunning && actionIcon(actions[0])" class="command-icon" :class="`command-icon--${actionIcon(actions[0])}`"></view>{{ actions[0].Label }}
      </button>
      <button v-if="actions.length > 1" class="more-command" :disabled="actionRunning" @tap="openMoreActions">更多</button>
    </view>
  </mci-page-shell>
</template>

<script>
import { buildFriendShare, buildTimelineShare } from '@/utils/share.js'
import { themeMixin } from '@/utils/theme.js'
import { V8, getUser } from '@/utils/request.js'
import { readFormRecord } from '@/platform/configured-read-api.mjs'
import { formatFieldValue, openForm } from '@/platform/business-runtime.js'
import { normalizeUploadItems, publicAssetUrl } from '@/platform/display.js'
import { fieldDisplayValue, hydrateNativeFormOptions } from '@/platform/native-form.js'
import { isStandaloneChildLayout } from '@/platform/related-tab-layout.mjs'
import { loadModuleDefinition } from '@/platform/module-registry.js'
import { compileDetailPreset, loadModuleViewManifest } from '@/platform/view-manifest.js'
import { executeViewAction, isActionVisible } from '@/platform/view-actions.js'
import { loadViewMetricValues } from '@/platform/view-metrics.js'
import { collectModuleActions } from '@/platform/view-schema-core.mjs'
import { showRowActionSheet } from '@/platform/row-action-sheet.js'
import { recordTimelineConfig } from '@/platform/record-timeline.mjs'
import MciBusinessRelatedList from '@/components/mci-business-related-list/mci-business-related-list.vue'

export default {
  onShareAppMessage() { return buildFriendShare(this, 'pages/module/detail') },
  onShareTimeline() { return buildTimelineShare(this, 'pages/module/detail') },
  components: { MciBusinessRelatedList },
  mixins: [themeMixin],
  data() {
    return {
      menuId: '',
      rowId: '',
      config: {},
      row: {},
      preset: {},
      loading: true,
      error: '',
      expanded: {},
      activeFormTabKey: '',
      actionRunning: false,
      metricValues: {}
    }
  },
  computed: {
    pageTitle() { return this.config.title ? `${this.config.title}详情` : '业务详情' },
    heroTitle() {
      const field = this.preset.titleField || this.config.titleField
      const fallback = this.preset.fallbackTitleField
      return field && this.row[field] ? this.display(field, this.row[field])
        : fallback && this.row[fallback] ? this.display(fallback, this.row[fallback]) : this.pageTitle
    },
    heroMeta() {
      const field = this.preset.metaField
      return field && this.row[field] ? this.display(field, this.row[field]) : ''
    },
    heroStatus() {
      const field = this.preset.statusField || this.config.statusField
      return field && this.row[field] ? this.display(field, this.row[field]) : ''
    },
    heroBackground() {
      return this.preset.background ? publicAssetUrl(this.preset.background) : ''
    },
    heroImage() {
      const field = this.preset.imageField
      const upload = field ? normalizeUploadItems(this.row[field])[0] : null
      return upload && upload.Path ? publicAssetUrl(upload.Path) : (this.preset.icon || this.config.icon || '/static/microi-blue-256.png')
    },
    metrics() {
      return (this.preset.metrics || []).map((metric) => {
        const key = metric.key || metric.field || metric.apiEngineKey
        const remote = String(metric.source || '').toLowerCase() === 'apiengine'
        const rawValue = remote ? this.metricValues[key] : this.row[metric.field]
        const formatted = formatFieldValue(rawValue, metric.format)
        return {
          key,
          label: metric.label || metric.field,
          value: formatted === '-' ? '-' : `${formatted}${metric.suffix || ''}`
        }
      }).filter((item) => item.value && item.value !== '-')
    },
    actions() {
      return collectModuleActions(this.config.menu, 'Detail', this.preset.actions || [])
        .filter((action) => isActionVisible(action, this.row))
    },
    groups() {
      const groups = this.config.definition?.relatedGroups || this.config.definition?.groups || []
      const activeGroups = this.formTabs.length
        ? groups.filter((group) => group.tabKey === this.activeFormTabKey)
        : groups
      return activeGroups.map((group) => ({
        ...group,
        relatedTabs: this.embeddedChildRelatedForGroup(group),
        selectorTabs: this.embeddedOpenTableRelatedForGroup(group)
      })).filter((group) => (group.fields || []).length || group.relatedTabs.length || group.selectorTabs.length)
    },
    formTabs() {
      return (this.config.definition?.formTabs || []).map((tab) => ({
        ...tab,
        label: tab.name
      }))
    },
    related() {
      const definition = this.config.definition || {}
      return {
        childFields: definition.childFields || [],
        joinFields: definition.joinFields || [],
        openTableFields: definition.openTableFields || [],
        joinTableFields: definition.joinTableFields || []
      }
    },
    relatedTabs() {
      const toTabs = (fields, type) => fields.map((field) => ({
        key: `${type}:${field.Id || field.Name}`,
        label: field.Label || field.Name || '关联业务',
        type,
        field
      }))
      return [
        ...toTabs(this.related.childFields, 'child'),
        ...toTabs(this.related.joinFields, 'join'),
        ...toTabs(this.related.openTableFields, 'openTable'),
        ...toTabs(this.related.joinTableFields, 'joinTable')
      ]
    },
    activeRelatedTabs() {
      if (!this.formTabs.length) return this.relatedTabs
      return this.relatedTabs.filter((item) => item.field.formTabKey === this.activeFormTabKey)
    },
    standaloneRelatedTabs() {
      return this.activeRelatedTabs.filter((item) => !this.isEmbeddedRelated(item))
    },
    standaloneListMode() {
      return !this.loading && !this.error && isStandaloneChildLayout(this.groups, this.standaloneRelatedTabs)
    }
  },
  onLoad(options) {
    this.menuId = decodeURIComponent(options.menuId || '')
    this.rowId = decodeURIComponent(options.id || '')
    this.loadDetail()
  },
  methods: {
    isTimelineField(field) { return Boolean(recordTimelineConfig(field)) },
    actionIcon(action) {
      const icon = String(action.Icon || '')
      if (/(^check$|fa-check)/.test(icon)) return 'check'
      return action.ActionType === 'Navigate' || action.ActionType === 'OpenForm' ? 'arrow' : ''
    },
    openMoreActions() {
      if (!this.actionRunning) showRowActionSheet(this.actions.slice(1), (action) => this.runAction(action))
    },
    isEmbeddedChildRelated(item) {
      return item?.type === 'child' && Boolean(item.field?.layoutGroupKey)
    },
    isEmbeddedOpenTableRelated(item) {
      return item?.type === 'openTable' && Boolean(item.field?.layoutGroupKey)
    },
    isEmbeddedRelated(item) {
      return this.isEmbeddedChildRelated(item) || this.isEmbeddedOpenTableRelated(item)
    },
    embeddedRelatedForGroup(group) {
      return this.activeRelatedTabs.filter((item) =>
        this.isEmbeddedRelated(item) && item.field.layoutGroupKey === group.key
      )
    },
    embeddedChildRelatedForGroup(group) {
      return this.embeddedRelatedForGroup(group).filter((item) => item.type === 'child')
    },
    embeddedOpenTableRelatedForGroup(group) {
      return this.embeddedRelatedForGroup(group).filter((item) => item.type === 'openTable')
    },
    async loadDetail(refresh = false) {
      this.loading = true
      this.error = ''
      try {
        this.config = await loadModuleDefinition(this.menuId, refresh)
        const [rowResult, manifest] = await Promise.all([
          readFormRecord(V8, {
            tableName: this.config.table,
            rowId: this.rowId,
            menuId: this.config.menuId,
            definition: this.config.definition
          }),
          loadModuleViewManifest(this.config, {
            scene: 'Detail',
            device: 'Mobile',
            user: getUser() || {},
            refresh
          })
        ])
        if (!rowResult || Number(rowResult.Code) !== 1) {
          throw new Error(rowResult && rowResult.Msg || '数据不存在或无权访问')
        }
        this.row = rowResult.Data || {}
        this.preset = compileDetailPreset(manifest) || {}
        const definition = this.config.definition
        const record = this.row
        await hydrateNativeFormOptions(definition, record, {
          menuId: this.config.menuId,
          moduleEngineKey: this.config.menu?.ModuleEngineKey,
          timeoutMs: 8000,
          isCurrent: () => this.config.definition === definition && this.row === record
        })
        this.metricValues = await loadViewMetricValues(this.preset.metrics || [], {
          form: this.row,
          user: getUser() || {},
          menu: this.config.menu || { Id: this.config.menuId }
        })
        this.expanded = {}
        this.$nextTick(() => {
          this.initializeFormTabs()
          this.groups.forEach((group, index) => {
            this.expanded[index] = group.source === 'Ungrouped' || group.defaultExpanded !== false
          })
        })
      } catch (error) {
        this.error = error.message || '详情加载失败'
      } finally {
        this.loading = false
      }
    },
    field(name) {
      return (this.config.definition?.fields || []).find((field) => field.Name === name)
    },
    display(name, value) {
      const field = this.field(name)
      return field ? fieldDisplayValue(field, value) : String(value ?? '-')
    },
    toggleGroup(group, index) {
      if (!group || group.source !== 'CollapseGroup') return
      this.expanded[index] = !this.expanded[index]
    },
    initializeFormTabs() {
      if (!this.formTabs.some((item) => item.key === this.activeFormTabKey)) {
        this.activeFormTabKey = this.formTabs[0]?.key || ''
      }
    },
    selectFormTab(tab) {
      if (!tab || !tab.key) return
      this.activeFormTabKey = tab.key
      this.expanded = {}
      this.$nextTick(() => {
        this.groups.forEach((group, index) => {
          this.expanded[index] = group.source === 'Ungrouped' || group.defaultExpanded !== false
        })
      })
    },
    async runAction(action) {
      if (this.actionRunning) return
      this.actionRunning = true
      try {
        await executeViewAction(action, {
          form: this.row,
          user: getUser() || {},
          menu: this.config.menu || {},
          tableName: this.config.table,
          refresh: () => this.loadDetail(true)
        })
      } finally {
        this.actionRunning = false
      }
    },
    openEdit() {
      openForm({
        table: this.config.table,
        rowId: this.rowId,
        mode: 'Edit',
        title: `编辑${this.config.title}`,
        menuId: this.config.menuId,
        menuAliases: this.config.menuAliases
      })
    },
    goBack() {
      uni.navigateBack({ fail: () => uni.switchTab({ url: '/pages/workspace/index' }) })
    }
  }
}
</script>

<style scoped>
.module-detail { min-height: 100vh; background: #f4f8fa; }
.edit-command { flex: 1; min-width: 0; height: 82rpx; display: flex; align-items: center; justify-content: center; gap: 12rpx; margin: 0; padding: 0 16rpx; border: 0; border-radius: 10rpx; color: #fff; background: #e94b2c; font-size: 25rpx; font-weight: 700; line-height: 82rpx; transition: transform .15s ease; }
.edit-command::after { border: 0; }
.edit-command--secondary { color: #cb4327; background: #fff1ec; }
.edit-command[disabled] { opacity: .65; }
.more-command { flex: 0 0 90rpx; margin: 0; padding: 0; border: 0; background: transparent; color: #48616b; font-size: 23rpx; line-height: 82rpx; }
.more-command::after { border: 0; }
.command-icon { position: relative; display: inline-block; flex: 0 0 auto; width: 25rpx; height: 25rpx; }
.command-icon--check::before { content: ''; position: absolute; left: 3rpx; top: 1rpx; width: 11rpx; height: 20rpx; border-right: 3rpx solid currentColor; border-bottom: 3rpx solid currentColor; transform: rotate(42deg); }
.command-icon--edit::before { content: ''; position: absolute; left: 10rpx; top: 0; width: 7rpx; height: 22rpx; border: 2rpx solid currentColor; border-radius: 2rpx; transform: rotate(40deg); }
.command-icon--arrow::before { content: ''; position: absolute; left: 3rpx; top: 5rpx; width: 14rpx; height: 14rpx; border-right: 3rpx solid currentColor; border-top: 3rpx solid currentColor; transform: rotate(45deg); }
.edit-command--pressed { transform: scale(.98); }
.detail-content { padding-bottom: calc(128rpx + var(--mci-safe-bottom)); }
.detail-action-bar { position: fixed; right: 0; bottom: 0; left: 0; z-index: 30; display: flex; align-items: center; gap: 16rpx; padding: 16rpx 22rpx calc(16rpx + var(--mci-safe-bottom)); border-top: 1rpx solid #e5edef; background: #fff; box-shadow: 0 -8rpx 28rpx rgba(17, 52, 66, .06); }
.entity-hero { position: relative; overflow: hidden; color: #fff; background: #063b5c; }
.entity-hero__background { position: absolute; inset: 0; width: 100%; height: 100%; opacity: .72; }
.entity-hero__shade { position: absolute; inset: 0; background: linear-gradient(100deg, rgba(3, 48, 73, .95) 0%, rgba(3, 60, 88, .78) 48%, rgba(4, 89, 119, .34) 100%); }
.entity-hero__main { position: relative; z-index: 1; display: flex; align-items: flex-start; gap: 20rpx; padding: 34rpx 28rpx 30rpx; }
.entity-hero__icon { box-sizing: border-box; flex: 0 0 auto; width: 94rpx; height: 94rpx; padding: 10rpx; border-radius: 14rpx; background: rgba(255, 255, 255, .94); }
.entity-hero__copy { min-width: 0; display: flex; flex: 1; flex-direction: column; gap: 8rpx; }
.entity-hero__title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 34rpx; font-weight: 700; }
.entity-hero__meta { opacity: .82; font-size: 24rpx; line-height: 1.5; overflow-wrap: anywhere; }
.entity-hero__status { flex: 0 0 auto; align-self: flex-start; padding: 9rpx 14rpx; border-radius: 6px; background: rgba(229, 70, 37, .88); font-size: 21rpx; }
.metric-strip { position: relative; z-index: 1; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); padding: 0 24rpx 28rpx; }
.metric-strip > view { min-width: 0; display: flex; flex-direction: column; align-items: center; gap: 5rpx; border-right: 1px solid rgba(255, 255, 255, .2); }
.metric-strip > view:last-child { border-right: 0; }
.metric-strip text:first-child { overflow: hidden; width: 100%; text-align: center; text-overflow: ellipsis; white-space: nowrap; font-size: 29rpx; font-weight: 750; }
.metric-strip text:last-child { opacity: .72; font-size: 21rpx; }
.related-tab-panel { margin-top: 14rpx; background: #fff; }
.detail-section { margin-top: 16rpx; border-top: 1px solid #e5edef; border-bottom: 1px solid #e5edef; background: #fff; }
.detail-section__header { min-height: 86rpx; display: flex; align-items: center; justify-content: space-between; padding: 0 26rpx; color: #17313b; font-size: 28rpx; font-weight: 750; }
.detail-section__header > view { display: flex; align-items: center; gap: 12rpx; }
.detail-section__bar { width: 7rpx; height: 32rpx; border-radius: 4rpx; background: linear-gradient(180deg, #e54625, #ff7b42); }
.detail-section__copy { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 4rpx; }
.detail-section__copy text:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.detail-section__copy text:last-child:not(:first-child) { overflow: hidden; color: #94a3a8; font-size: 20rpx; font-weight: 400; text-overflow: ellipsis; white-space: nowrap; }
.detail-section__header > view text:last-child { color: #94a3a8; font-size: 20rpx; font-weight: 500; }
.detail-section__header > text { color: #81969d; font-size: 26rpx; }
.detail-section__body { padding: 0 26rpx; }
.detail-section__selector-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14rpx; padding: 18rpx 0; border-bottom: 1px solid #e5eef1; background: linear-gradient(180deg, #f8fbfc, #fbfdfd); }
.detail-field { display: grid; grid-template-columns: 190rpx minmax(0, 1fr); gap: 20rpx; align-items: start; padding: 20rpx 0; border-top: 1px solid #edf2f4; }
.detail-field__label { color: #82949b; font-size: 24rpx; line-height: 1.6; }
.detail-field--stacked { grid-template-columns: minmax(0, 1fr); gap: 16rpx; }
.detail-field__value { min-width: 0; color: #294750; font-size: 25rpx; line-height: 1.6; overflow-wrap: anywhere; }
.detail-field__value :deep(.native-control--readonly) { min-height: auto; padding: 0; border: 0; background: transparent; }
.detail-bottom-space { height: calc(40rpx + var(--mci-safe-bottom)); }
.state-panel { min-height: 62vh; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14rpx; padding: 40rpx; text-align: center; }
.state-panel__title { color: #17313b; font-size: 31rpx; font-weight: 750; }
.state-panel__text { color: #7b8f97; font-size: 24rpx; }
.state-panel .mci-btn { min-width: 220rpx; margin-top: 12rpx; }
@media (prefers-reduced-motion: reduce) { .edit-command { transition: none; } }
</style>
