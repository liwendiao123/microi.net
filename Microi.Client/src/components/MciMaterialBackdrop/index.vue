<template>
    <div v-if="material !== 'Solid'" class="mci-material-backdrop" :style="backdropStyle" aria-hidden="true"></div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, watch } from 'vue';
import { useDiyStore } from '@/pinia';
import { DiyCommon } from '@/utils/diy.common.js';
import { getLoginAppearanceUser } from '@/utils/login-appearance.js';
import { cssWallpaperValue } from '@/utils/theme-material.js';
import { resolveLoginResourceUrl } from '@/utils/login-branding.js';
import { observeMaterialTableClipping } from '@/utils/material-table-clipping.js';
import { getWallpaperRuntime, prepareFrameworkWallpaper, previewRuntimeWallpaper, preloadWallpaper } from '@/utils/wallpaper-runtime.js';

const store = useDiyStore();
const user = computed(() => getLoginAppearanceUser(store));
const material = computed(() => store.themeMaterial || 'Solid');
const scene = computed(() => store.loginAppearanceActive || !store.Token ? 'login' : 'desktop');
const runtime = computed(() => getWallpaperRuntime(store));
const resolveUrl = value => resolveLoginResourceUrl(value, (path, noImage) => DiyCommon.GetServerPath(path, noImage));
const backdropStyle = computed(() => ({ '--mci-material-wallpaper': cssWallpaperValue(runtime.value[`${scene.value}Url`] || resolveUrl(store.SysConfig?.[scene.value === 'desktop' ? 'DesktopBgImg' : 'LoginBgImg'])) }));
let generation = 0;
let stopTableClipping;
// 透明固定列不能用近实色底挡住后方字迹；只裁掉滚入固定区域的普通单元格绘制。
// 与全局背景同生命周期，Solid/退出时恢复原样，菜单、表单与子表共用该观察器。
onMounted(() => { stopTableClipping = observeMaterialTableClipping(document); });
// 不为实色界面下载目录；租户/API变化立即清空并使在途响应失效，不能把上一租户图片带入新界面。
watch(() => [store.ApiBase, store.OsClient, material.value !== 'Solid', scene.value, store.materialWallpaperId, user.value.Id, user.value.DesktopBg, user.value.RandomDesktopBg, store.SysConfig?.LoginBgImg, store.SysConfig?.LoginBgImgRandom, store.SysConfig?.DesktopBgImg, store.SysConfig?.DesktopBgImgRandom], async ([api, tenant, enabled, currentScene, wallpaperId = ''], previous) => {
    const request = ++generation;
    if (!enabled || !api || !tenant) return;
    try {
        const selected = previous && previous[4] !== wallpaperId && runtime.value.rows.find(row => row.Id === wallpaperId);
        if (selected) {
            // 明确手选不先抽另一张随机图；确认图片可用后只覆盖本document的当前场景。
            if (await preloadWallpaper(selected.Url) && request === generation) previewRuntimeWallpaper(store, currentScene, selected);
            return;
        }
        const result = await prepareFrameworkWallpaper(store, currentScene, DiyCommon, { user: user.value });
        if (request !== generation || api !== store.ApiBase || tenant !== store.OsClient) return;
    } catch { /* 背景增强失败保留语义底色，不阻止页面和登录。 */ }
}, { immediate: true });
onBeforeUnmount(() => { generation += 1; stopTableClipping?.(); });
</script>
