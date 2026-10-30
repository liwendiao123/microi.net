<template>
  <el-image
    :src="media.url.value || undefined"
    @error="media.onError"
    fit="fill"
    style="width: 100%; height: 100%"
  ></el-image>
</template>

<script setup name="image-widget">
import { usePublicMediaSource } from '@/utils/use-public-media-source'
import { defineProps } from 'vue'
const props = defineProps({
  widgetObj: {
    type: Object,
    required: true,
  },
})
const media = usePublicMediaSource(() => props.widgetObj.widgetParams[0]?.value)
</script>

<style lang="scss" scoped></style>
