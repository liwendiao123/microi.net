<template>
  <view class="order-overview">
    <button class="order-overview__heading" :aria-expanded="opened"
      :aria-label="(opened ? '收起' : '展开') + '商品概览'"
      hover-class="order-overview__heading--pressed" @tap="opened = !opened">
      <text class="order-overview__title">商品概览</text>
      <view class="order-overview__heading-meta">
        <text v-if="state.status === 'ready'" class="order-overview__total">设备合计 {{ state.total === null ? '待核对' : state.total + ' 台' }}</text>
        <view class="order-overview__arrow" :class="{ 'order-overview__arrow--opened': opened }" aria-hidden="true"></view>
      </view>
    </button>
    <view v-if="opened" class="order-overview__body">
    <view v-if="state.status === 'loading'" class="order-overview__skeleton" aria-label="商品概览加载中" aria-busy="true">
      <view v-for="index in 2" :key="index"></view>
    </view>
    <view v-else-if="state.status === 'error'" class="order-overview__error">
      <text>{{ state.message }}</text>
      <button class="order-overview__button" hover-class="order-overview__button--pressed" @tap="load">重新加载</button>
    </view>
    <template v-else>
      <text v-if="!state.items.length" class="order-overview__empty">暂无订单商品</text>
      <view v-for="item in visibleItems" :key="item.key" class="order-overview__item">
        <view class="order-overview__copy">
          <text class="order-overview__name">{{ item.name }}</text>
          <text class="order-overview__model">{{ item.model }}</text>
        </view>
        <text class="order-overview__quantity">{{ item.quantity === null ? '待核对' : item.quantity + ' 台' }}</text>
      </view>
      <text v-if="state.missing" class="order-overview__warning">{{ state.missing }} 条商品数量待核对</text>
      <button v-if="state.items.length > 3" class="order-overview__button order-overview__expand"
        :aria-expanded="expanded" hover-class="order-overview__button--pressed" @tap="expanded = !expanded">
        {{ expanded ? '收起' : '展开全部（共 ' + state.items.length + ' 项）' }}
      </button>
    </template>
    </view>
  </view>
</template>

<script>
import { V8 } from '@/utils/request.js'
import { loadOrderProductOverview } from '../order-product-overview.mjs'

export default {
  name: 'XjyOrderProductOverview',
  props: { orderId: { type: String, required: true }, menuId: { type: String, default: '' }, revision: { type: Number, default: 0 } },
  // 整体折叠与“展开全部商品”分别保存；刷新数据时保留用户当前的阅读状态。
  data() { return { state: { status: 'loading' }, opened: true, expanded: false, requestId: 0, disposed: false } },
  computed: {
    loadKey() { return JSON.stringify([this.orderId, this.menuId, this.revision]) },
    visibleItems() { return this.expanded ? this.state.items : this.state.items.slice(0, 3) }
  },
  watch: {
    loadKey: { immediate: true, handler() { this.load() } },
    orderId() { this.expanded = false; this.opened = true }
  },
  mounted() { uni.$on('microi:data-changed', this.handleDataChanged) },
  beforeUnmount() {
    this.disposed = true
    this.requestId++
    uni.$off('microi:data-changed', this.handleDataChanged)
  },
  methods: {
    // 商品列表未展开也独立取汇总；切换订单、返回刷新和销毁后均拒绝旧请求回写。
    async load() {
      const requestId = ++this.requestId, loadKey = this.loadKey
      this.state = { status: 'loading' }
      try {
        const state = await loadOrderProductOverview({ orderId: this.orderId, menuId: this.menuId,
          run: (key, params) => V8.ApiEngine.Run(key, params, { checkCode: false }) })
        if (!this.disposed && requestId === this.requestId && loadKey === this.loadKey) this.state = state
      } catch (error) {
        if (!this.disposed && requestId === this.requestId && loadKey === this.loadKey) {
          this.state = { status: 'error', message: error?.message || '商品概览加载失败' }
        }
      }
    },
    handleDataChanged(payload = {}) {
      if (String(payload.table || '').toLowerCase() === 'diy_dingdansp') this.load()
    }
  }
}
</script>

<style scoped>
.order-overview { margin: 0 0 14rpx; padding: 6rpx 26rpx 8rpx; background: var(--mci-bg-elevated, #fff); }
.order-overview__heading { display: flex; align-items: center; justify-content: space-between; gap: 12rpx; width: 100%; min-height: 88rpx; margin: 0; padding: 0; border: 0; border-radius: 0; color: var(--mci-text-primary, #18313d); background: var(--mci-bg-elevated, #fff); line-height: 1.5; text-align: left; }
.order-overview__heading::after { border: 0; }
.order-overview__heading--pressed { opacity: .65; }
.order-overview__heading:focus-visible { outline: 2px solid var(--mci-color-primary, #087fba); outline-offset: -2px; }
.order-overview__heading-meta { display: flex; align-items: center; justify-content: flex-end; flex-shrink: 0; gap: 20rpx; }
.order-overview__arrow { flex: none; width: 14rpx; height: 14rpx; margin-right: 4rpx; border-top: 2rpx solid var(--mci-text-secondary, #647c87); border-right: 2rpx solid var(--mci-text-secondary, #647c87); transform: rotate(135deg); transition: transform .18s ease; }
.order-overview__arrow--opened { transform: rotate(-45deg); }
.order-overview__title { color: var(--mci-text-primary, #18313d); font-size: 27rpx; font-weight: 700; }
.order-overview__total { color: var(--mci-color-primary, #087fba); font-size: 24rpx; font-weight: 600; }
.order-overview__item { display: flex; align-items: center; gap: 20rpx; padding: 16rpx 0; border-top: 1rpx solid var(--mci-border-color, #e3edf1); }
.order-overview__copy { flex: 1; min-width: 0; }
.order-overview__name, .order-overview__model { display: block; line-height: 1.5; overflow-wrap: anywhere; word-break: break-all; }
.order-overview__name { color: var(--mci-text-primary, #18313d); font-size: 26rpx; font-weight: 600; }
.order-overview__model { margin-top: 4rpx; color: var(--mci-text-secondary, #647c87); font-size: 24rpx; }
.order-overview__quantity { flex: none; color: var(--mci-text-primary, #18313d); font-size: 26rpx; font-weight: 600; font-variant-numeric: tabular-nums; }
.order-overview__empty, .order-overview__warning { display: block; padding: 14rpx 0; color: var(--mci-text-secondary, #647c87); font-size: 24rpx; line-height: 1.5; }
.order-overview__error { display: flex; align-items: center; justify-content: space-between; gap: 16rpx; color: var(--mci-text-secondary, #647c87); font-size: 24rpx; }
.order-overview__button { flex: none; display: flex; align-items: center; justify-content: center; min-height: 88rpx; margin: 0; padding: 0 12rpx; border: 0; border-radius: 6rpx; color: var(--mci-color-primary, #087fba); background: var(--mci-bg-elevated, #fff); font-size: 24rpx; line-height: 1.5; }
.order-overview__button::after { border: 0; }
.order-overview__button--pressed { opacity: .65; }
.order-overview__button:focus-visible { outline: 2px solid var(--mci-color-primary, #087fba); outline-offset: -2px; }
.order-overview__expand { width: 100%; border-top: 1rpx solid var(--mci-border-color, #e3edf1); }
.order-overview__skeleton { display: grid; gap: 12rpx; padding: 8rpx 0 16rpx; }
.order-overview__skeleton view { height: 80rpx; border-radius: 6rpx; background: linear-gradient(90deg, var(--mci-skeleton-base, #edf2f5) 25%, var(--mci-skeleton-highlight, #f7fafb) 50%, var(--mci-skeleton-base, #edf2f5) 75%); background-size: 200% 100%; animation: overview-shimmer 1.5s ease-in-out infinite; }
@keyframes overview-shimmer { from { background-position: 100% 0; } to { background-position: -100% 0; } }
@media (prefers-reduced-motion: reduce) { .order-overview__skeleton view { animation: none; } .order-overview__arrow { transition: none; } }
</style>
