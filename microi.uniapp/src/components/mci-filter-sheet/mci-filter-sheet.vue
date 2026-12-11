<template>
  <view v-if="visible" class="filter-layer" role="dialog" aria-label="更多筛选">
    <view class="filter-layer__mask" @tap="close" />
    <view class="filter-sheet" @tap.stop>
      <view class="filter-sheet__handle" aria-hidden="true" />
      <view class="filter-sheet__head">
        <view>
          <text class="filter-sheet__title">更多筛选</text>
          <text v-if="title" class="filter-sheet__subtitle">{{ title }}</text>
        </view>
        <view class="filter-sheet__close" hover-class="filter-sheet__pressed" aria-label="关闭筛选" @tap="close">
          <view class="filter-sheet__close-icon" aria-hidden="true" />
        </view>
      </view>

      <scroll-view class="filter-sheet__body" scroll-y>
        <view v-for="field in fields" :key="field.key" class="filter-field">
          <view class="filter-field__head">
            <text class="filter-field__label">{{ field.label }}</text>
            <text v-if="field.hint" class="filter-field__hint">{{ field.hint }}</text>
          </view>
          <mci-list-filter-field :field="field" :model-value="draft[field.key]" :menu-id="menuId"
            :module-engine-key="moduleEngineKey" :form-data="formData"
            @update:model-value="setValue(field.key, $event)" />
        </view>
        <view v-if="!fields.length" class="filter-sheet__empty">当前模块没有配置高级筛选项</view>
        <view class="filter-sheet__body-spacer" aria-hidden="true" />
      </scroll-view>

      <view class="filter-sheet__footer">
        <view class="filter-sheet__button filter-sheet__button--ghost" hover-class="filter-sheet__pressed" @tap="reset">
          <view class="filter-sheet__reset-icon" aria-hidden="true" />
          <text>清空</text>
        </view>
        <view class="filter-sheet__button filter-sheet__button--primary" hover-class="filter-sheet__pressed" @tap="apply">
          <view class="filter-sheet__apply-icon" aria-hidden="true" />
          <text>查看结果</text>
        </view>
      </view>
    </view>
  </view>
</template>

<script>
import MciListFilterField from '@/components/mci-list-filter-field/mci-list-filter-field.vue'
import { validateListFilters } from '@/platform/list-filter-fields.mjs'

function cloneValues(value) {
  if (!value || typeof value !== 'object') return {}
  try { return JSON.parse(JSON.stringify(value)) } catch (error) { return { ...value } }
}

export default {
  name: 'MciFilterSheet',
  components: { MciListFilterField },
  props: {
    visible: { type: Boolean, default: false },
    fields: { type: Array, default: () => [] },
    values: { type: Object, default: () => ({}) },
    title: { type: String, default: '' },
    menuId: { type: String, default: '' },
    moduleEngineKey: { type: String, default: '' }
  },
  emits: ['close', 'apply', 'reset'],
  data() {
    return { draft: cloneValues(this.values) }
  },
  computed: {
    formData() {
      return Object.fromEntries(this.fields.map((field) => [field.field, this.draft[field.key]]))
    }
  },
  watch: {
    visible(value) {
      if (value) this.draft = cloneValues(this.values)
    },
    values: {
      deep: true,
      handler(value) {
        if (!this.visible) this.draft = cloneValues(value)
      }
    }
  },
  methods: {
    setValue(key, value) {
      this.draft = { ...this.draft, [key]: value }
    },
    close() { this.$emit('close') },
    reset() {
      this.draft = {}
      this.$emit('reset')
    },
    apply() {
      const message = validateListFilters(this.fields, this.draft)
      if (message) {
        uni.showToast({ title: message, icon: 'none' })
        return
      }
      this.$emit('apply', cloneValues(this.draft))
    }
  }
}
</script>

<style scoped>
.filter-layer { position: fixed; inset: 0; z-index: 80; }
.filter-layer__mask { position: absolute; inset: 0; background: rgba(8, 28, 38, .46); }
.filter-sheet { position: absolute; left: 0; right: 0; bottom: 0; height: min(82vh, 1120rpx); display: flex; flex-direction: column; overflow: hidden; border-radius: 28rpx 28rpx 0 0; color: var(--mci-text-primary, #17313b); background: var(--mci-bg-elevated, #fff); box-shadow: 0 -18rpx 45rpx rgba(10, 43, 58, .18); }
.filter-sheet__handle { flex: none; width: 76rpx; height: 8rpx; margin: 14rpx auto 4rpx; border-radius: 8rpx; background: #d8e1e5; }
.filter-sheet__head { flex: none; min-height: 106rpx; padding: 16rpx 26rpx 14rpx 30rpx; display: flex; align-items: center; justify-content: space-between; border-bottom: 1rpx solid var(--mci-border-color, #e3ebee); box-sizing: border-box; }
.filter-sheet__head > view:first-child { min-width: 0; display: flex; flex-direction: column; }
.filter-sheet__title { font-size: 32rpx; font-weight: 750; }
.filter-sheet__subtitle { margin-top: 4rpx; color: var(--mci-text-secondary, #748991); font-size: 23rpx; line-height: 32rpx; }
.filter-sheet__close { width: 68rpx; height: 68rpx; display: flex; align-items: center; justify-content: center; border-radius: 16rpx; }
.filter-sheet__close-icon { position: relative; width: 28rpx; height: 28rpx; }
.filter-sheet__close-icon::before, .filter-sheet__close-icon::after { position: absolute; top: 13rpx; left: 2rpx; width: 25rpx; height: 3rpx; border-radius: 3rpx; background: currentColor; content: ''; }
.filter-sheet__close-icon::before { transform: rotate(45deg); }
.filter-sheet__close-icon::after { transform: rotate(-45deg); }
.filter-sheet__body { min-height: 0; flex: 1; }
.filter-field { padding: 22rpx 30rpx 24rpx; border-bottom: 1rpx solid var(--mci-border-color, #edf2f4); }
.filter-field__head { display: flex; align-items: center; justify-content: space-between; gap: 12rpx; }
.filter-field__label { font-size: 25rpx; font-weight: 680; }
.filter-field__hint { color: var(--mci-text-secondary, #7d9198); font-size: 20rpx; }
.filter-sheet__empty { padding: 90rpx 30rpx; color: var(--mci-text-secondary, #7d9198); font-size: 24rpx; text-align: center; }
.filter-sheet__body-spacer { height: 30rpx; }
.filter-sheet__footer { flex: none; padding: 18rpx 26rpx calc(18rpx + var(--mci-safe-bottom, 0px)); display: grid; grid-template-columns: 210rpx minmax(0, 1fr); gap: 18rpx; border-top: 1rpx solid var(--mci-border-color, #e3ebee); background: var(--mci-bg-elevated, #fff); }
.filter-sheet__button { height: 82rpx; display: flex; align-items: center; justify-content: center; gap: 12rpx; border-radius: 14rpx; box-sizing: border-box; font-size: 27rpx; font-weight: 700; }
.filter-sheet__button--ghost { border: 1rpx solid var(--mci-border-color, #d6e2e6); color: #506b76; background: var(--mci-bg-soft, #f7fafb); }
.filter-sheet__button--primary { color: #fff; background: var(--mci-color-primary, #087da8); box-shadow: 0 8rpx 18rpx rgba(8, 125, 168, .18); }
.filter-sheet__reset-icon { width: 24rpx; height: 24rpx; border: 3rpx solid currentColor; border-right-color: transparent; border-radius: 50%; box-sizing: border-box; transform: rotate(-35deg); }
.filter-sheet__apply-icon { width: 25rpx; height: 13rpx; border-left: 4rpx solid currentColor; border-bottom: 4rpx solid currentColor; transform: rotate(-45deg) translateY(-2rpx); }
.filter-sheet__pressed { opacity: .68; }
</style>

<style scoped>
.filter-layer__mask { background: rgba(15,23,42,.38); backdrop-filter: blur(3px); }
.filter-sheet { border: 0; border-radius: 32rpx 32rpx 0 0; box-shadow: 0 -18rpx 48rpx rgba(15,23,42,.16); }
.filter-sheet__handle { border-radius: 8rpx; background: #d1d5db; }
.filter-sheet__head { border-bottom-color: var(--mci-divider, #e5e7eb); }
.filter-sheet__title { color: var(--mci-text-primary, #111827); }
.filter-sheet__subtitle { color: var(--mci-text-secondary, #667280); }
.filter-sheet__close { width: 88rpx; height: 88rpx; }
.filter-field { padding: 22rpx 24rpx 26rpx; border-bottom-color: var(--mci-divider, #e5e7eb); }
.filter-field__label { color: var(--mci-text-primary, #111827); }
.filter-sheet__footer { border-top-color: var(--mci-divider, #e5e7eb); box-shadow: 0 -8rpx 24rpx rgba(15,23,42,.06); }
.filter-sheet__button { min-height: 88rpx; height: 88rpx; border-radius: 18rpx; }
.filter-sheet__button--ghost { border: 1rpx solid var(--mci-divider, #e5e7eb); color: var(--mci-text-secondary, #667280); }
.filter-sheet__button--primary { background: var(--mci-color-primary, #2563eb); box-shadow: none; }
</style>
