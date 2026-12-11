<template>
  <view class="mci-list-add" role="button" aria-label="新增"
    hover-class="mci-list-add--pressed" @tap="$emit('add')">
    <text>＋</text>
  </view>
</template>

<script>
export default {
  name: 'MciListAdd',
  emits: ['add']
}
</script>

<style scoped>
.mci-list-add {
  position: fixed;
  right: max(28rpx, var(--mci-safe-right, 0px));
  bottom: calc(34rpx + var(--mci-safe-bottom, 0px));
  z-index: 5;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 92rpx;
  height: 92rpx;
  border: 4rpx solid rgba(255, 255, 255, 0.88);
  border-radius: 50%;
  background: #e94b2c;
  color: var(--mci-text-on-primary, #fff);
  box-shadow: 0 10rpx 28rpx rgba(233, 75, 44, 0.3);
  font-size: 44rpx;
  transition: transform 150ms ease;
}

.mci-list-add--pressed { transform: scale(.9); }
@media (prefers-reduced-motion: reduce) {
  .mci-list-add { transition: none; }
}
</style>
