import { ref, watch, onBeforeUnmount } from 'vue';
import { DiyCommon } from './diy.common';
import { publicMediaContext } from './use-public-media-source';
import { createPublicHtmlMediaProjection } from './public-html-media.mjs';

export function createDiyPublicHtmlMediaProjection(getExtraContext = () => null) {
  return createPublicHtmlMediaProjection({ getContext: () => [publicMediaContext(), getExtraContext()],
    resolve: source => DiyCommon.GetPublicResourceRoute(source, { Limit: false }),
    reportFailure: source => DiyCommon.GetPublicResourceFallback(source) });
}
export function usePublicHtmlMedia(getHtml, getAllowPublic = () => true) {
  const html = ref(''), container = ref(null);
  const projection = createDiyPublicHtmlMediaProjection(() => [getHtml(), getAllowPublic()]);
  watch(() => [getHtml(), getAllowPublic(), publicMediaContext()], async () => {
    html.value = '';
    const selected = await projection.project(getHtml(), { allowPublic: getAllowPublic() === true });
    if (selected && projection.current(selected)) html.value = selected.html;
  }, { immediate: true, deep: true });
  onBeforeUnmount(() => { projection.dispose(); html.value = ''; });
  return { html, container, onError: event => projection.fallback(event.target, container.value) };
}
