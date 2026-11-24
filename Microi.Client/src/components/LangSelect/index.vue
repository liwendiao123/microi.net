<template>
    <el-dropdown trigger="hover" class="international" @command="handleSetLanguage">
        <div class="international-trigger" :class="{ compact }" :title="currentLabel" :aria-label="`当前语言：${currentLabel}`">
            <font-awesome-icon v-if="compact" icon="fa-solid fa-language" aria-hidden="true" />
            <span v-else style="font-size: 13px;">{{ currentLabel }}</span>
        </div>
        <template #dropdown>
            <el-dropdown-menu style="max-height: 500px; overflow: auto">
                <el-dropdown-item
                    v-for="item in supportedLocales"
                    :key="item.value"
                    :command="item.value"
                >
                    {{ item.label }}
                </el-dropdown-item>
            </el-dropdown-menu>
        </template>
    </el-dropdown>
</template>

<script>
import { computed, watch } from "vue";
import { useAppStore, useDiyStore, usePermissionStore } from "@/pinia";
import { refreshDynamicMenuRoutes } from "@/utils/dynamic-menu-routes";
import {
    setI18nLocale,
    normalizeLocale,
    getStoredLanguage,
    getSupportedLocalesBySysLangs,
    resolveSysLocale
} from "@/lang";

export default {
    name: "LangSelect",
    props: {
        compact: {
            type: Boolean,
            default: false
        }
    },
    setup() {
        const appStore = useAppStore();
        const diyStore = useDiyStore();
        const permissionStore = usePermissionStore();
        const supportedLocales = computed(() => getSupportedLocalesBySysLangs(diyStore.SysConfig && diyStore.SysConfig.SysLangs));
        const applyLocale = (locale) => {
            const nextLocale = resolveSysLocale(diyStore.SysConfig, locale);
            if (normalizeLocale(diyStore.Lang) !== nextLocale) {
                diyStore.setLang(nextLocale);
            }
            if (normalizeLocale(appStore.language) !== nextLocale) {
                appStore.setLanguage(nextLocale);
            }
            setI18nLocale(nextLocale);
            return nextLocale;
        };
        watch(
            () => [diyStore.SysConfig && diyStore.SysConfig.SysLangs, diyStore.SysConfig && diyStore.SysConfig.SysLang],
            () => {
                applyLocale(getStoredLanguage() || diyStore.Lang || appStore.language);
            },
            { immediate: true }
        );
        const currentLocale = computed(() => {
            return resolveSysLocale(diyStore.SysConfig, diyStore.Lang || appStore.language || getStoredLanguage());
        });
        const currentLabel = computed(() => {
            const found = supportedLocales.value.find((l) => l.value === currentLocale.value);
            return found ? found.label : (supportedLocales.value[0] && supportedLocales.value[0].label) || "English";
        });
        return {
            appStore,
            diyStore,
            permissionStore,
            supportedLocales,
            currentLocale,
            currentLabel
        };
    },
    methods: {
        async handleSetLanguage(lang) {
            const n = resolveSysLocale(this.diyStore.SysConfig, lang);
            const revision = (this._languageSelectionRevision || 0) + 1;
            this._languageSelectionRevision = revision;
            const isCurrent = () => revision === this._languageSelectionRevision
                && this.currentLocale === n
                && (!this.DiyCommon || this.DiyCommon.GetCurrentLang() === n);
            try {
                if (this.DiyCommon && typeof this.DiyCommon.ChangeLang === "function") {
                    if (await this.DiyCommon.ChangeLang(n, true) !== n) return;
                } else {
                    setI18nLocale(n);
                    this.appStore.setLanguage(n);
                    this.diyStore.setLang(n);
                }
            } catch {
                return;
            }
            if (isCurrent()) await this.reloadMenuRoutesForLang(n, isCurrent);
        },
        async reloadMenuRoutesForLang(locale, isCurrent) {
            try {
                const routes = await refreshDynamicMenuRoutes({
                    permissionStore: this.permissionStore,
                    router: this.$router,
                    roles: ["admin"],
                    reason: "language-change",
                    locale,
                    isCurrent
                });
                if (!routes || !isCurrent()) return;
                try {
                    window.dispatchEvent(new CustomEvent("microi:lang-routes-reloaded", { detail: { locale } }));
                } catch {}
            } catch (error) {
                console.warn("[LangSelect] reload menu routes failed:", error);
            }
        }
    }
};
</script>

<style lang="scss" scoped>
.international {
    display: flex;
    align-items: center;
    cursor: pointer;

    .language-icon {
        font-size: 20px;
    }
}
.international-trigger {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 30px;
    white-space: nowrap;

    &.compact {
        width: 40px;
        height: 40px;
        font-size: 20px;
    }
}
</style>
