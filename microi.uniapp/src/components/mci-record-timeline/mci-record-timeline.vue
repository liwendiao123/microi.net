<template>
  <view class="record-timeline">
    <text v-if="!timeline.items.length" class="record-timeline__empty">{{ timeline.invalid ? '记录暂时无法展示，请稍后重试' : (config.EmptyText || '暂无记录') }}</text>
    <view v-for="item in visibleItems" :key="item.key" class="record-timeline__item">
      <view class="record-timeline__dot" :class="`record-timeline__dot--${item.tone}`"></view>
      <view class="record-timeline__card">
        <view class="record-timeline__heading"><text class="record-timeline__title">{{ item.title }}</text><text class="record-timeline__time">{{ item.time }}</text></view>
        <view v-for="(field, index) in item.fields" :key="index" class="record-timeline__field"><text class="record-timeline__label">{{ field.label }}</text><text class="record-timeline__value">{{ field.value }}</text></view>
      </view>
    </view>
    <button v-if="timeline.items.length > limit" class="record-timeline__more" @tap.stop="limit += 10">展开更多记录（{{ timeline.items.length - limit }}）</button>
    <button v-else-if="limit > 3 && timeline.items.length > 3" class="record-timeline__more" @tap.stop="limit = 3">收起记录</button>
  </view>
</template>

<script>
import { buildRecordTimeline } from '@/platform/record-timeline.mjs'
export default {
  name: 'MciRecordTimeline',
  props: { value: { type: [String, Array, Object], default: '' }, config: { type: Object, default: () => ({}) } },
  data() { return { limit: 3 } },
  computed: {
    timeline() { return buildRecordTimeline(this.value, this.config) },
    visibleItems() { return this.timeline.items.slice(0, this.limit) }
  },
  watch: { value() { this.limit = 3 } }
}
</script>

<style scoped>
.record-timeline { width: 100%; }
.record-timeline__item { position: relative; padding: 0 0 20rpx 28rpx; }
.record-timeline__item::before { content: ''; position: absolute; left: 7rpx; top: 20rpx; bottom: 0; width: 2rpx; background: #dce9ed; }
.record-timeline__item:last-of-type::before { display: none; }
.record-timeline__dot { position: absolute; left: 0; top: 22rpx; width: 16rpx; height: 16rpx; border-radius: 50%; background: #1689ab; }
.record-timeline__dot--success { background: #169774; }
.record-timeline__dot--warning { background: #d59026; }
.record-timeline__dot--danger { background: #d85840; }
.record-timeline__card { padding: 22rpx; border: 1rpx solid #e3edf0; border-radius: 16rpx; background: #f6fafb; }
.record-timeline__heading { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8rpx 16rpx; margin-bottom: 12rpx; }
.record-timeline__title { color: #244a58; font-size: 26rpx; font-weight: 600; }
.record-timeline__time { color: #7c929b; font-size: 22rpx; }
.record-timeline__field { display: flex; align-items: flex-start; gap: 18rpx; padding: 5rpx 0; font-size: 24rpx; line-height: 1.65; }
.record-timeline__label { flex: 0 0 144rpx; color: #81949b; }
.record-timeline__value { flex: 1; min-width: 0; color: #36535e; white-space: pre-wrap; overflow-wrap: anywhere; }
.record-timeline__empty { color: #8a9ca3; font-size: 24rpx; }
.record-timeline__more { margin: 0; padding: 8rpx; color: #087da8; background: transparent; font-size: 24rpx; line-height: 1.8; }
.record-timeline__more::after { border: 0; }
</style>
