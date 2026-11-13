<template>
    <section class="mci-first-password-change" data-mci-ui-root aria-label="修改初始密码">
        <p class="mci-first-password-change__intro">身份已验证。为保护账号，请先设置自己的密码，再进入系统。</p>
        <p class="mci-first-password-change__policy">{{ hint }}</p>
        <el-form v-if="state.phase === 'Ready'" label-position="top" @submit.prevent="submit">
            <el-form-item label="新密码">
                <el-input v-model="password" type="password" show-password autocomplete="new-password" :maxlength="200" autofocus />
            </el-form-item>
            <el-form-item label="再次输入新密码">
                <el-input v-model="confirmation" type="password" show-password autocomplete="new-password" :maxlength="200" @keyup.enter="submit" />
            </el-form-item>
        </el-form>
        <p v-if="notice" class="mci-first-password-change__status" role="status" aria-live="polite">{{ notice }}</p>
        <div class="mci-first-password-change__actions">
            <el-button :disabled="busy" @click="close">返回登录</el-button>
            <el-button v-if="state.phase === 'Ready'" type="primary" :disabled="!password || !confirmation" @click="submit">更新密码</el-button>
            <el-button v-if="state.phase === 'Unknown'" type="primary" @click="inspect">查询原请求</el-button>
            <el-button v-if="busy" type="primary" loading disabled>{{ state.phase === 'Submitting' ? '正在保存' : '正在查询' }}</el-button>
        </div>
    </section>
</template>

<script setup>
import { computed, onBeforeUnmount, ref } from 'vue';
import { ElButton, ElForm, ElFormItem, ElInput } from 'element-plus';
import { createFirstPasswordChangeFlow, passwordPolicyHint } from './first-password-change.mjs';

const props = defineProps({ result: { type: Object, required: true }, post: { type: Function, required: true },
    completed: { type: Function, required: true }, cancel: { type: Function, required: true } });
const password = ref(''), confirmation = ref(''), state = ref({ phase: 'Ready' }), localError = ref('');
const flow = createFirstPasswordChangeFlow({ result: props.result, post: props.post,
    newRequestId: () => crypto.randomUUID(), changed: value => { state.value = value; } });
state.value = flow.snapshot();
const hint = computed(() => passwordPolicyHint(state.value.policy));
const busy = computed(() => state.value.phase === 'Submitting' || state.value.phase === 'Inspecting');
const notice = computed(() => localError.value || state.value.message);
function wipe() { password.value = ''; confirmation.value = ''; }
async function submit() {
    localError.value = '';
    try {
        const operation = flow.complete(password.value, confirmation.value);
        wipe(); // Clear immediately after the request has captured its fixed payload.
        if (await operation) props.completed();
    } catch (error) { localError.value = error?.message || '改密请求无效。'; }
}
async function inspect() {
    localError.value = '';
    try { if (await flow.inspect()) props.completed(); }
    catch (error) { localError.value = error?.message || '暂时无法查询原结果。'; }
}
function close() { if (!busy.value) { wipe(); flow.dispose(); props.cancel(); } }
onBeforeUnmount(() => { wipe(); flow.dispose(); });
</script>

<style scoped>
.mci-first-password-change { color: var(--mci-text-primary, var(--el-text-color-primary)); }
.mci-first-password-change__intro { margin: 0 0 12px; line-height: 1.6; }
.mci-first-password-change__policy { margin: 0 0 16px; color: var(--mci-text-secondary, var(--el-text-color-secondary)); line-height: 1.5; overflow-wrap: anywhere; }
.mci-first-password-change__status { margin: 12px 0; line-height: 1.5; overflow-wrap: anywhere; }
.mci-first-password-change__actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; margin-top: 16px; }
.mci-first-password-change__actions :deep(.el-button) { margin: 0; min-height: 36px; display: inline-flex; align-items: center; justify-content: center; }
@media (pointer: coarse) { .mci-first-password-change__actions :deep(.el-button) { min-height: 44px; } }
</style>
