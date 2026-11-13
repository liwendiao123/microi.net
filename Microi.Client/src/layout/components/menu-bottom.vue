<template>
    <div class="menu-bottom-bg" v-if="SysConfig && MenuBottomContent">
        <div class="container">
            <div class="row">
                <div class="col-md-24 item" v-safe-html="MenuBottomContent"></div>
            </div>
        </div>
    </div>
</template>
<script>
import { computed } from "vue";
import { useDiyStore } from "@/pinia";
import { resolveMenuBottomContent } from "@/utils/menu-bottom-content.js";

export default {
    name: "MenuBottom",
    setup() {
        const diyStore = useDiyStore();
        const OsClient = computed(() => diyStore.OsClient);
        const SysConfig = computed(() => diyStore.SysConfig);

        return {
            diyStore,
            OsClient,
            SysConfig
        };
    },
    computed: {
        MenuBottomContent() {
            return resolveMenuBottomContent({
                content: this.SysConfig?.MenuBottomContent,
                osVersion: this.$root?.OsVersion || "",
                companyName: this.SysConfig?.CompanyName || "",
                sysTitle: this.SysConfig?.SysTitle || ""
            });
        }
    }
};
</script>
<style lang="scss">
.menu-bottom-bg { flex:0 0 auto; box-sizing:border-box; width:100%; position:relative; z-index:1; padding:4px 8px; font-size:11px; line-height:1.5; color:var(--sidebar-footer-text-color, #f8fafc); background:transparent;
 .container,.row { margin:0; padding:0; width:100%; }
 .item { display:flex; flex-wrap:wrap; justify-content:center; align-items:center; gap:2px 6px; padding:0; line-height:1.6; text-align:center; overflow-wrap:anywhere; color:inherit; }
 .item > .col-md-12 { flex:1 1 auto; width:auto; max-width:100%; }
 a,.item * { color:inherit!important; }
 a:focus-visible { outline:2px solid currentColor; outline-offset:2px; }
 .icon { width:16px; height:16px; }
 .item svg,.item svg * { fill:currentColor!important; }
}
</style>
