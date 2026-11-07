<template>
  <view v-if="contact.value" class="mci-detail-contact-phone">
    <text v-if="contact.showNumber" class="mci-detail-contact-phone__number">{{ contact.value }}</text>
    <button v-if="contact.dialNumber" class="mci-detail-contact-phone__call"
      :aria-label="`拨打${contact.label || '联系电话'}`" hover-class="mci-detail-contact-phone__call--pressed"
      @tap.stop="$emit('dial', contact.dialNumber)">
      <text class="mci-detail-contact-phone__icon" aria-hidden="true">☎</text>
    </button>
  </view>
</template>

<script>
export default {
  name: 'MciDetailContactPhone',
  props: { contact: { type: Object, required: true } },
  emits: ['dial']
}
</script>

<style scoped>
.mci-detail-contact-phone { display: flex; flex: none; align-items: center; max-width: 100%; gap: 2px; }
.mci-detail-contact-phone__number { color: var(--mci-text-secondary, #526d79); font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
.mci-detail-contact-phone__call { display: flex; flex: none; align-items: center; justify-content: center; width: 44px; height: 44px; min-width: 44px; margin: 0; padding: 0; border: 0; border-radius: 4px; background: transparent; color: var(--mci-text-link, #087eaf); line-height: 1; }
.mci-detail-contact-phone__call::after { border: 0; }
.mci-detail-contact-phone__icon { display: flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 4px; background: var(--mci-bg-soft, #edf7fc); font-size: 19px; }
.mci-detail-contact-phone__call--pressed { opacity: .65; }
</style>
