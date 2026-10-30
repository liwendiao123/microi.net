import { ref, watch, onBeforeUnmount } from 'vue';
import { DiyCommon } from './diy.common';
import pinia, { useDiyStore } from '@/pinia';
import { createPublicMediaConsumer } from './public-media-consumer.mjs';

export function publicMediaContext() {
  return [DiyCommon.GetApiBase(), DiyCommon.GetOsClient(), DiyCommon.GetFileServer(), useDiyStore(pinia).SysConfig?.FileServerBak || ''];
}
export function createDiyPublicMediaConsumer(getValue) {
  return createPublicMediaConsumer({ getValue, getContext: publicMediaContext,
    resolve: source => DiyCommon.GetPublicResourceRoute(source, { Limit: false }),
    reportFailure: source => DiyCommon.GetPublicResourceFallback(source) });
}
export function usePublicMediaSource(getValue) {
  const url = ref(''); let ticket = null;
  const consumer = createDiyPublicMediaConsumer(getValue);
  watch(() => [getValue(), publicMediaContext()], async () => {
    // Clear before awaiting so the first network request cannot go to both OSS and NAS.
    url.value = ''; ticket = null;
    const selected = await consumer.select();
    if (selected && consumer.current(selected)) { ticket = selected; url.value = selected.url; }
  }, { immediate: true, deep: true });
  onBeforeUnmount(() => { consumer.dispose(); ticket = null; url.value = ''; });
  return { url, onError() { if (ticket) { const fallback = consumer.fallback(ticket); if (fallback !== null) url.value = fallback; } } };
}
