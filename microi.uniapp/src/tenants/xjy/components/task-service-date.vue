<template>
  <view class="mci-service-date">
    <picker class="mci-service-date__date" mode="date" :value="date" :disabled="disabled" @change="$emit('update:date', $event.detail.value)">
      <view class="mci-service-date__value" hover-class="mci-service-date__pressed">
        <text :class="{ 'mci-service-date__placeholder': !date }">{{ date || placeholder }}</text>
      </view>
    </picker>
    <picker v-if="showTime" class="mci-service-date__time" mode="time" :value="time" :disabled="disabled" @change="$emit('update:time', $event.detail.value)">
      <view class="mci-service-date__value" hover-class="mci-service-date__pressed">
        <text :class="{ 'mci-service-date__placeholder': !time }">{{ time || '选择时间' }}</text>
      </view>
    </picker>
    <!-- 清除按钮与 picker 平级，避免清空时同时弹出原生选择器。 -->
    <button v-if="date || time" class="mci-service-date__clear" :disabled="disabled" :aria-label="`清除${label}`"
      hover-class="mci-service-date__clear--pressed" @tap.stop="clear"><text>×</text></button>
    <picker class="mci-service-date__arrow" mode="date" :value="date" :disabled="disabled" @change="$emit('update:date', $event.detail.value)">
      <view class="mci-service-date__value" hover-class="mci-service-date__pressed"><text>›</text></view>
    </picker>
  </view>
</template>

<script>
export default {
  props: {
    disabled: { type: Boolean, default: false },
    date: { type: String, default: '' },
    time: { type: String, default: '' },
    showTime: { type: Boolean, default: false },
    label: { type: String, default: '时间' },
    placeholder: { type: String, default: '选择日期' }
  },
  emits: ['update:date', 'update:time'],
  methods: {
    clear() {
      if (this.disabled) return
      // 保留原有草稿的日期/时分分存契约；一次清除两个值，避免留下不可提交的半个时间。
      this.$emit('update:date', '')
      if (this.showTime) this.$emit('update:time', '')
    }
  }
}
</script>

<style scoped>
.mci-service-date{display:flex;align-items:center;min-width:0;min-height:70rpx;box-sizing:border-box;border:1px solid var(--mci-border-strong,#dce7eb);border-radius:var(--mci-shape-input,8px);color:var(--mci-text-primary,#18343e);background:var(--mci-bg-muted,#f9fbfc);font-size:var(--mci-native-field-font-size,26rpx)}
.mci-service-date__date{flex:1;min-width:0}
.mci-service-date__date .mci-service-date__value{padding-left:22rpx}
.mci-service-date__value{display:flex;align-items:center;min-height:70rpx;box-sizing:border-box}
.mci-service-date__value>text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mci-service-date__time{flex:none;width:160rpx;border-left:1px solid var(--mci-border,#e6edef)}
.mci-service-date__time .mci-service-date__value{justify-content:center}
.mci-service-date__placeholder{color:var(--mci-text-tertiary,#8a9ba2)}
.mci-service-date__clear{display:flex;align-items:center;justify-content:center;flex:none;width:70rpx;height:70rpx;margin:0;padding:0;border:0;border-radius:var(--mci-shape-input,8px);color:var(--mci-text-secondary,#607983);background:transparent;line-height:1}
.mci-service-date__clear::after{border:0}
.mci-service-date__clear>text{display:flex;align-items:center;justify-content:center;width:34rpx;height:34rpx;border:1px solid var(--mci-border-strong,#b8c8cf);border-radius:50%;font-size:28rpx;line-height:1;box-sizing:border-box}
.mci-service-date__arrow{flex:none;width:52rpx;color:var(--mci-text-secondary,#7d929a);font-size:38rpx}
.mci-service-date__arrow .mci-service-date__value{justify-content:center;padding-right:12rpx}
.mci-service-date__pressed,.mci-service-date__clear--pressed{background:var(--mci-bg-hover,#edf4f7)}
</style>
