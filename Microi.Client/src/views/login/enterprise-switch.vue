<template>
    <main class="enterprise-switch-page">
        <el-result v-if="error" icon="warning" title="业务系统切换未完成" :sub-title="error">
            <template #extra><el-button type="primary" @click="router.replace('/login')">返回登录</el-button></template>
        </el-result>
        <section v-else class="enterprise-switch-progress" role="status" aria-live="polite">
            <h1>正在切换业务系统</h1>
            <p>正在验证统一身份和目标系统权限。</p>
            <el-skeleton :rows="2" animated />
        </section>
    </main>
</template>

<script setup>
import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useUserStore } from '@/pinia/modules/user';
import { DiyCommon } from '@/utils/microi.net.import';
import { createEnterpriseSwitchProof, enterpriseSwitchInput, enterpriseSwitchUrl } from '@/utils/enterprise-switch.js';

const route = useRoute();
const router = useRouter();
const error = ref('');
const proofKey = 'microi:enterprise-switch';
const engineKey = 'platform-enterprise-session';

async function exchange(action, values) {
    const osClient = DiyCommon.GetOsClient();
    const result = await DiyCommon.PostAsync({
        url: `/apiengine/${engineKey}?OsClient=${encodeURIComponent(osClient)}`,
        data: { Action: action, ...values }, dataType: 'json',
        skipAuthorization: action !== 'Authorize', suppressAuthFailure: true, suppressErrorNotification: true,
        timeout: 20000
    });
    if (result?.Code !== 1) throw new Error(result?.Msg || '授权验证失败，请返回原系统重新发起。');
    return result.Data;
}

onMounted(async () => {
    try {
        const { stage, code, state } = enterpriseSwitchInput(route.query);
        const cleanAddress = new URL(window.location.href);
        cleanAddress.hash = '/enterprise-switch';
        window.history.replaceState(window.history.state, document.title, cleanAddress);
        if (stage === 'begin') {
            const proof = await createEnterpriseSwitchProof();
            sessionStorage.setItem(proofKey, JSON.stringify({ state: proof.state, verifier: proof.verifier }));
            const grant = await exchange('Begin', { Code: code, State: proof.state, Challenge: proof.challenge });
            location.replace(enterpriseSwitchUrl(grant, 'authorize'));
            return;
        }
        if (stage === 'authorize') {
            const grant = await exchange('Authorize', { Code: code });
            location.replace(enterpriseSwitchUrl(grant, 'redeem'));
            return;
        }
        const proof = JSON.parse(sessionStorage.getItem(proofKey) || 'null');
        sessionStorage.removeItem(proofKey);
        if (!proof || proof.state !== state) throw new Error('此浏览器未发起该切换请求，请重新切换。');
        const grant = await exchange('Redeem', { Code: code, State: state, Verifier: proof.verifier });
        if (grant?.OsClient !== DiyCommon.GetOsClient() || !grant.Token) throw new Error('目标会话与当前系统不匹配。');
        await useUserStore().resetToken();
        DiyCommon.ApplyAuthorizationToken(grant.Token, '');
        await router.replace('/');
    } catch (failure) {
        sessionStorage.removeItem(proofKey);
        error.value = failure.message || '切换请求已失效，请返回原系统重新发起。';
    }
});
</script>

<style scoped>
.enterprise-switch-page { display: grid; place-items: center; min-height: 100dvh; padding: 16px; background: var(--mci-bg-page); }
.enterprise-switch-progress { width: min(100%, 380px); padding: 18px; border: 1px solid var(--el-border-color); border-radius: var(--mci-radius-sm, 8px); background: var(--mci-bg-card); }
.enterprise-switch-progress h1 { margin: 0; font-size: 20px; }
.enterprise-switch-progress p { color: var(--el-text-color-secondary); }
</style>
