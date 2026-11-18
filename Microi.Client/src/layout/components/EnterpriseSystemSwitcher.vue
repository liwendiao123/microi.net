<template>
        <el-dialog v-model="visible" title="切换业务系统" width="min(560px, 94vw)" append-to-body destroy-on-close>
            <p>只显示本人已经获得访问资格且目录同步完成的系统。</p>
            <el-alert v-if="error" :title="error" type="error" :closable="false" />
            <el-skeleton v-if="loading" :rows="3" animated />
            <el-empty v-else-if="!systems.length" description="当前没有可切换的企业系统" />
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
.enterprise-system-options { display: flex; flex-wrap: wrap; gap: 12px; padding: 16px 0; }
.enterprise-system-options :deep(.el-button) { margin: 0; min-height: 44px; }
</style>
