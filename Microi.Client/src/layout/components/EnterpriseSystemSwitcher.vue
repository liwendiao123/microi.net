<template>
        <el-dialog v-model="visible" title="切换业务系统" width="min(560px, 94vw)" append-to-body destroy-on-close>
            <p class="enterprise-system-help">有效企业成员可切换已获授权的系统，进入后使用目标系统的角色和权限。</p>
            <el-alert v-if="error" :title="error" type="error" :closable="false" />
            <el-skeleton v-if="loading" :rows="3" animated />
            <el-empty v-else-if="!error && !systems.some(system => !system.Current)" description="当前帐号没有可切换的系统" :image-size="58">
                <p class="enterprise-system-help">请由主租户管理员核对成员授权、有效期和同步状态。本地帐号可从所属系统的登录页登录。</p>
            </el-empty>
            <div v-else class="enterprise-system-options">
                <el-button v-for="system in systems" :key="system.OsClient" :disabled="system.Current || loading"
                    @click="switchSystem(system.OsClient)">{{ system.OsClient }}{{ system.Current ? '（当前系统）' : '' }}</el-button>
            </div>
        </el-dialog>
</template>

<script>
import { enterpriseSwitchUrl } from '@/utils/enterprise-switch.js';

export default {
    name: 'EnterpriseSystemSwitcher',
    data: () => ({ visible: false, loading: false, error: '', systems: [] }),
    methods: {
        async open() {
            this.visible = true;
            this.loading = true;
            this.error = '';
            this.systems = [];
            try {
                const reply = await this.DiyCommon.ApiEngine.Run('platform-enterprise-session', { Action: 'Systems' });
                if (reply?.Code !== 1) throw new Error(reply?.Msg || '请先更新系统账号应用。');
                if (!Array.isArray(reply.Data?.Systems)) throw new Error('系统列表未返回，请刷新后重试。');
                this.systems = reply.Data.Systems;
            } catch (error) { this.error = error.message; }
            finally { this.loading = false; }
        },
        async switchSystem(target) {
            this.loading = true;
            this.error = '';
            try {
                const reply = await this.DiyCommon.ApiEngine.Run('platform-enterprise-session', { Action: 'Switch', Target: target });
                if (reply?.Code !== 1) throw new Error(reply?.Msg || '无法开始切换系统。');
                location.replace(enterpriseSwitchUrl(reply.Data, 'begin'));
            } catch (error) { this.error = error.message; this.loading = false; }
        }
    }
};
</script>

<style scoped>
.enterprise-system-help { margin: 0 0 8px; color: var(--el-text-color-regular); font-size: 13px; line-height: 1.5; }
.enterprise-system-options { display: flex; flex-wrap: wrap; gap: 8px; padding: 8px 0; }
.enterprise-system-options :deep(.el-button) { margin: 0; min-height: 36px; }
@media (pointer: coarse) {
    .enterprise-system-options :deep(.el-button) { min-height: 44px; }
}
</style>
