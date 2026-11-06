<template>
    <div v-if="material !== 'Solid'" class="mci-material-backdrop" :style="backdropStyle" aria-hidden="true"></div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useDiyStore } from '@/pinia';
import { DiyCommon } from '@/utils/diy.common.js';
import { getLoginAppearanceUser } from '@/utils/login-appearance.js';
import { materialWallpaper, cssWallpaperValue } from '@/utils/theme-material.js';
import { normalizeLoginWallpapers } from '@/utils/login-wallpaper.js';
import { resolveLoginResourceUrl } from '@/utils/login-branding.js';
import { observeMaterialTableClipping } from '@/utils/material-table-clipping.js';

const store = useDiyStore();
const rows = ref([]);
const user = computed(() => getLoginAppearanceUser(store));
const material = computed(() => store.themeMaterial || 'Solid');
const resolveUrl = value => resolveLoginResourceUrl(value, (path, noImage) => DiyCommon.GetServerPath(path, noImage));
const backdropStyle = computed(() => ({ '--mci-material-wallpaper': cssWallpaperValue(materialWallpaper(rows.value, store.materialWallpaperId || user.value.LoginWallpaper, store.SysConfig?.LoginBgImg, resolveUrl)) }));
let generation = 0;
let loadedCatalogKey = '';
let stopTableClipping;
// 透明固定列不能用近实色底挡住后方字迹；只裁掉滚入固定区域的普通单元格绘制。
// 与全局背景同生命周期，Solid/退出时恢复原样，菜单、表单与子表共用该观察器。
onMounted(() => { stopTableClipping = observeMaterialTableClipping(document); });
// 不为实色界面下载目录；租户/API变化立即清空并使在途响应失效，不能把上一租户图片带入新界面。
watch(() => [store.ApiBase, store.OsClient, material.value !== 'Solid', store.materialWallpaperId], async ([api, tenant, enabled, wallpaperId = '']) => {
    const key = `${api}|${tenant}`;
    // 已有目录切图不重载/闪回全局背景；首次目录失败后，面板选图可触发有界重试。
    if (enabled && loadedCatalogKey === key && rows.value.length && (!wallpaperId || rows.value.some(row => row.Id === wallpaperId))) return;
    const request = ++generation;
    rows.value = [];
    loadedCatalogKey = '';
    if (!enabled || !api || !tenant) return;
    try {
        const result = await DiyCommon.PostAsync({ url: '/apiengine/platform-login-wallpapers', data: { OsClient: tenant }, skipAuthorization: true, suppressAuthFailure: true, suppressErrorNotification: true });
        if (request !== generation || api !== store.ApiBase || tenant !== store.OsClient) return;
        if (result?.Code === 1) {
            rows.value = normalizeLoginWallpapers(result.Data, (path, noImage) => DiyCommon.GetServerPath(path, noImage));
            loadedCatalogKey = key;
        }
    } catch { /* 背景增强失败保留语义底色，不阻止页面和登录。 */ }
}, { immediate: true });
onBeforeUnmount(() => { generation += 1; stopTableClipping?.(); });
</script>
