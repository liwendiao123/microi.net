<template>
  <view class="payment-order">
    <button class="payment-order__heading" :aria-expanded="opened" :aria-label="(opened ? '收起' : '展开') + '订单信息'"
      hover-class="payment-order__heading--pressed" @tap="toggle">
      <view class="payment-order__title"><view class="payment-order__mark"></view><text>订单信息</text></view>
      <view class="payment-order__meta"><text>{{ orderNo }}</text><view class="payment-order__chevron" :class="{'payment-order__chevron--open':opened}" aria-hidden="true"></view></view>
    </button>
    <view v-if="opened" class="payment-order__body">
      <mci-skeleton v-if="state.status === 'loading'" type="form" :rows="4" />
      <view v-else-if="state.status === 'error'" class="payment-order__message" role="alert">
        <text>{{ state.message }}</text><button class="payment-order__retry" @tap="load">重新加载</button>
      </view>
      <text v-else-if="state.status === 'empty'" class="payment-order__empty">{{ state.message }}</text>
      <template v-else-if="state.status === 'ready'">
        <view v-for="item in state.rows" :key="item.name" class="payment-order__row" :class="{'payment-order__row--amount':item.name === 'DingdanJE'}">
          <text class="payment-order__label">{{ item.label }}</text><text class="payment-order__value">{{ item.value }}</text>
        </view>
        <view v-if="state.contractField" class="payment-order__contract">
          <view class="payment-order__contract-heading"><text>{{ state.contractField.Label || '合同附件' }}</text><text>点击附件查看</text></view>
          <mci-native-field :field="state.contractField" :model-value="state.row[state.contractField.Name] || ''"
            :table-name="orderTable" :form-data="state.row" :form-data-id="state.orderId" :menu-id="state.menuId" readonly />
        </view>
        <button class="payment-order__detail" hover-class="payment-order__detail--pressed" @tap="viewOrder">
          <view class="payment-order__document" aria-hidden="true"><view></view><view></view></view>
          <text>查看订单详情</text><view class="payment-order__detail-arrow" aria-hidden="true"></view>
        </button>
      </template>
    </view>
  </view>
</template>

<script>
import { V8 } from '@/utils/request.js'
import { findMenu } from '@/platform/business-runtime.js'
import { loadNativeFormDefinition, fieldDisplayValue } from '@/platform/native-form.js'
import { loadPaymentOrder, PAYMENT_ORDER_TABLE } from '../task-payment-order.mjs'

export default {
  name: 'XjyTaskPaymentOrder',
  props: { task: { type: Object, required: true } },
  emits: ['view-order'],
  data() { return { opened: false, state: { status: 'idle' }, requestId: 0, disposed: false, orderTable: PAYMENT_ORDER_TABLE } },
  computed: {
    loadKey() { return JSON.stringify([this.task.Id, this.task.DingdanID, this.task.KehuID]) },
    orderNo() { return this.state.rows?.find(item => item.name === 'DingdanBH')?.value || String(this.task.DingdanBH || '收款关联订单') }
  },
  watch: {
    loadKey() { this.requestId++; this.state = { status: 'idle' }; if (this.opened) this.load() }
  },
  mounted() { uni.$on('microi:data-changed', this.handleDataChanged) },
  beforeUnmount() { this.disposed = true; this.requestId++; uni.$off('microi:data-changed', this.handleDataChanged) },
  methods: {
    toggle() { this.opened = !this.opened; if (this.opened && this.state.status === 'idle') this.load() },
    async load() {
      const requestId = ++this.requestId, key = this.loadKey
      this.state = { status: 'loading' }
      try {
        const state = await loadPaymentOrder(this.task, {
          findMenu, loadDefinition: loadNativeFormDefinition, displayValue: fieldDisplayValue,
          getFormData: (table, params) => V8.FormEngine.GetFormData(table, params)
        })
        // 展开读取不阻塞收款表单；切换关联订单或销毁组件后不接受迟到结果。
        if (!this.disposed && requestId === this.requestId && key === this.loadKey) this.state = state
      } catch (error) {
        if (!this.disposed && requestId === this.requestId && key === this.loadKey) {
          this.state = { status: 'error', message: error?.message || error?.Msg || '订单信息读取失败，请重试' }
        }
      }
    },
    viewOrder() { if (this.state.status === 'ready') this.$emit('view-order', { orderId: this.state.orderId, menuId: this.state.menuId }) },
    handleDataChanged(payload = {}) {
      if (String(payload.table || '').toLowerCase() !== this.orderTable.toLowerCase()) return
      this.requestId++; this.state = { status: 'idle' }
      if (this.opened) this.load()
    }
  }
}
</script>

<style scoped>
.payment-order { margin-top: 14rpx; padding: 0 24rpx; background: var(--mci-bg-elevated, #fff); }
.payment-order__heading { display: flex; align-items: center; justify-content: space-between; gap: 20rpx; width: 100%; min-height: 88rpx; margin: 0; padding: 0; border: 0; border-radius: 0; background: transparent; color: var(--mci-text-primary, #244954); line-height: 1.5; text-align: left; }
.payment-order__heading::after, .payment-order__detail::after, .payment-order__retry::after { border: 0; }
.payment-order__title { display: flex; flex: none; align-items: center; gap: 13rpx; font-size: 27rpx; font-weight: 700; }
.payment-order__mark { width: 7rpx; height: 28rpx; border-radius: 3rpx; background: var(--mci-color-brand, #e54625); }
.payment-order__meta { display: flex; min-width: 0; align-items: center; justify-content: flex-end; gap: 20rpx; color: var(--mci-text-secondary, #718890); font-size: 22rpx; }
.payment-order__meta text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.payment-order__chevron { flex: none; width: 12rpx; height: 12rpx; margin-right: 5rpx; border-right: 2rpx solid currentColor; border-bottom: 2rpx solid currentColor; transform: rotate(45deg); transition: transform .18s ease; }
.payment-order__chevron--open { transform: rotate(225deg); }
.payment-order__body { padding-bottom: 24rpx; border-top: 1px solid var(--mci-border, #edf2f4); }
.payment-order__row { display: grid; grid-template-columns: 190rpx minmax(0, 1fr); gap: 20rpx; align-items: start; padding: 22rpx 0; border-bottom: 1px solid var(--mci-border, #edf2f4); font-size: 24rpx; line-height: 1.6; }
.payment-order__label { color: var(--mci-text-secondary, #607983); }
.payment-order__value { color: var(--mci-text-primary, #294b57); text-align: right; overflow-wrap: anywhere; word-break: break-all; font-variant-numeric: tabular-nums; }
.payment-order__row--amount .payment-order__value { color: var(--mci-text-link, #087da8); font-weight: 700; }
.payment-order__contract { padding: 22rpx 0 4rpx; }
.payment-order__contract-heading { display: flex; justify-content: space-between; gap: 16rpx; margin-bottom: 16rpx; color: var(--mci-text-secondary, #607983); font-size: 24rpx; line-height: 1.6; }
.payment-order__contract-heading text:last-child { color: var(--mci-text-tertiary, #86989f); font-size: 21rpx; }
.payment-order__detail { display: flex; align-items: center; justify-content: center; gap: 15rpx; width: 100%; min-height: 88rpx; margin: 24rpx 0 0; padding: 14rpx 22rpx; border: 1px solid var(--mci-border-strong, #c9dce4); border-radius: var(--mci-shape-button, 6px); box-sizing: border-box; color: var(--mci-text-link, #087da8); background: var(--mci-bg-muted, #f5f8fa); font-size: 25rpx; font-weight: 600; line-height: 1.4; }
.payment-order__document { display: flex; flex: none; flex-direction: column; justify-content: center; gap: 6rpx; width: 25rpx; height: 31rpx; padding: 4rpx; border: 2rpx solid currentColor; border-radius: 3rpx; box-sizing: border-box; }
.payment-order__document view { height: 2rpx; background: currentColor; }
.payment-order__detail-arrow { width: 10rpx; height: 10rpx; margin-left: 6rpx; border-top: 2rpx solid currentColor; border-right: 2rpx solid currentColor; transform: rotate(45deg); }
.payment-order__message { display: flex; align-items: center; gap: 20rpx; padding: 16rpx 0 0; color: var(--mci-text-secondary, #607983); font-size: 24rpx; line-height: 1.6; }
.payment-order__message text { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.payment-order__retry { flex: none; display: flex; align-items: center; justify-content: center; min-height: 88rpx; margin: 0; padding: 0 14rpx; background: transparent; color: var(--mci-text-link, #087da8); font-size: 24rpx; line-height: 1.4; }
.payment-order__empty { display: block; padding: 28rpx 0 6rpx; color: var(--mci-text-secondary, #607983); font-size: 24rpx; line-height: 1.6; }
.payment-order__heading--pressed, .payment-order__detail--pressed { opacity: .7; }
.payment-order__heading:focus-visible, .payment-order__detail:focus-visible, .payment-order__retry:focus-visible { outline: 2px solid var(--mci-color-primary, #087da8); outline-offset: -2px; }
@media (prefers-reduced-motion: reduce) { .payment-order__chevron { transition: none; } }
</style>
