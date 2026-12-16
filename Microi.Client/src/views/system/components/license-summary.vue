<template>
    <section class="mci-license-summary" :class="enterprise ? 'is-enterprise' : 'is-personal'">
        <div class="mci-license-pass">
            <div class="mci-license-pass__content">
                <span class="mci-license-valid"><span aria-hidden="true">✓</span> 授权有效</span>
                <div class="mci-license-pass__title">
                    <h2>{{ info.Company || (enterprise ? '企业版' : '个人版') }}</h2>
                    <span v-if="info.Company" class="mci-license-edition">{{ enterprise ? '企业版' : '个人版' }}</span>
                </div>
                <p class="mci-license-pass__subtitle">{{ enterprise ? 'Enterprise' : 'Personal' }} · {{ canManageLicense ? '授权详情与部署管理' : '当前租户生效授权' }}</p>
                <dl class="mci-license-metrics">
                    <div><dt>授权到期</dt><dd>{{ formatLicenseExpiration(info.ExpirationDate) }}</dd></div>
                    <div><dt>在线 AI</dt><dd>{{ info.OnlineAiLicensed === true ? '已授权' : '未授权' }}</dd></div>
                    <div><dt>当前租户</dt><dd>{{ currentOsClient || '未登记' }}</dd></div>
                </dl>
                <!-- 这里只承接展示和用户动作；主租户边界与实际授权判断仍由父页面及后端负责。 -->
                <div v-if="canManageLicense" class="mci-license-actions">
                    <el-button class="mci-license-refresh" :loading="verifying" @click="$emit('refresh')"><el-icon><Refresh /></el-icon>重新验证</el-button>
                    <el-button class="mci-license-renew" @click="$emit('apply')">续期或重新申请 <span aria-hidden="true">↗</span></el-button>
                </div>
                <p v-else class="mci-license-readonly">只读授权状态 · 由主租户管理员管理</p>
            </div>
            <div class="mci-license-art" aria-hidden="true">
                <svg viewBox="0 0 440 310" fill="none">
                    <defs>
                        <linearGradient :id="`${artId}-metal`" x1="100" y1="35" x2="325" y2="245" gradientUnits="userSpaceOnUse"><stop stop-color="var(--mci-license-metal-high)"/><stop offset=".24" stop-color="var(--mci-license-metal)"/><stop offset=".5" stop-color="var(--mci-license-metal-high)"/><stop offset=".75" stop-color="var(--mci-license-metal-low)"/><stop offset="1" stop-color="var(--mci-license-metal)"/></linearGradient>
                        <linearGradient :id="`${artId}-face`" x1="150" y1="65" x2="290" y2="230" gradientUnits="userSpaceOnUse"><stop stop-color="var(--mci-license-face-high)"/><stop offset="1" stop-color="var(--mci-license-face-low)"/></linearGradient>
                        <linearGradient :id="`${artId}-base`" x1="75" y1="246" x2="380" y2="280" gradientUnits="userSpaceOnUse"><stop stop-color="#111b2b"/><stop offset=".48" stop-color="#283446"/><stop offset="1" stop-color="#0b1320"/></linearGradient>
                        <radialGradient :id="`${artId}-halo`"><stop stop-color="var(--mci-license-metal)" stop-opacity=".3"/><stop offset="1" stop-color="var(--mci-license-metal)" stop-opacity="0"/></radialGradient>
                    </defs>
                    <ellipse cx="232" cy="170" rx="204" ry="137" :fill="`url(#${artId}-halo)`"/>
                    <g class="mci-license-art__platform">
                        <ellipse cx="230" cy="275" rx="171" ry="24" stroke="var(--mci-license-metal)" stroke-opacity=".22"/>
                        <path d="M86 244v23c0 30 291 30 291 0v-23" :fill="`url(#${artId}-base)`" stroke="var(--mci-license-metal-low)" stroke-width="2"/>
                        <ellipse cx="231" cy="244" rx="145" ry="23" :fill="`url(#${artId}-base)`" :stroke="`url(#${artId}-metal)`" stroke-width="4"/>
                        <ellipse cx="231" cy="245" rx="117" ry="16" stroke="var(--mci-license-metal)" stroke-opacity=".35"/>
                    </g>
                    <g class="mci-license-art__shield">
                        <path d="M228 28c28 20 59 30 91 36v83c0 55-37 91-91 116-54-25-91-61-91-116V64c32-6 63-16 91-36Z" fill="#060c17" fill-opacity=".6" transform="translate(7 7)"/>
                        <path d="M224 24c28 20 59 30 91 36v83c0 55-37 91-91 116-54-25-91-61-91-116V60c32-6 63-16 91-36Z" :fill="`url(#${artId}-metal)`" stroke="var(--mci-license-metal-high)" stroke-width="2"/>
                        <path d="M224 40c23 15 48 24 76 31v72c0 45-29 77-76 100-47-23-76-55-76-100V71c28-7 53-16 76-31Z" :fill="`url(#${artId}-face)`" stroke="var(--mci-license-metal-low)" stroke-width="3"/>
                        <path d="M224 48c21 13 43 22 68 28v66c0 41-26 71-68 92-42-21-68-51-68-92V76c25-6 47-15 68-28Z" stroke="var(--mci-license-metal-high)" stroke-opacity=".45"/>
                        <path d="M151 74c23-6 47-15 73-30" stroke="white" stroke-opacity=".8" stroke-width="3" stroke-linecap="round"/>
                        <g v-if="enterprise" :fill="`url(#${artId}-metal)`" stroke="var(--mci-license-metal-high)" stroke-linejoin="round">
                            <path d="m189 94 13 12 22-23 22 23 13-12-9 35h-52l-9-35Z" stroke-width="2"/>
                            <circle cx="189" cy="92" r="4"/><circle cx="224" cy="81" r="4"/><circle cx="259" cy="92" r="4"/>
                            <path d="m189 162 20 20 47-47 13 13-60 60-33-33 13-13Z" stroke-width="2"/>
                        </g>
                        <g v-else stroke="var(--mci-license-metal-high)" stroke-width="7" stroke-linecap="round"><circle cx="224" cy="112" r="20"/><path d="M184 176c2-38 78-38 80 0M200 199l15 14 30-31"/></g>
                    </g>
                    <path d="m99 128 5 13 13 5-13 5-5 13-5-13-13-5 13-5 5-13ZM344 67l3 8 8 3-8 3-3 8-3-8-8-3 8-3 3-8Z" fill="var(--mci-license-metal-high)" opacity=".65"/>
                </svg>
                <span>{{ enterprise ? 'ENTERPRISE' : 'PERSONAL' }}<small>{{ isCsWork ? 'CSWork LICENSE' : 'MICROI LICENSE' }}</small></span>
            </div>
        </div>
        <div class="mci-license-panels">
            <section class="mci-license-panel">
                <h3><el-icon><Document /></el-icon>{{ canManageLicense ? '授权详情' : '授权信息' }}<span>LICENSE DETAILS</span></h3>
                <dl class="mci-license-details" :class="{ 'is-single': !canManageLicense }">
                    <div v-if="canManageLicense || info.Company"><dt>授权公司</dt><dd>{{ info.Company || '—' }}</dd></div>
                    <template v-if="canManageLicense">
                        <div><dt>授权联系人</dt><dd>{{ info.Name || '—' }}</dd></div>
                        <div><dt>联系电话</dt><dd>{{ info.Phone || '—' }}</dd></div>
                        <div><dt>激活账号/姓名</dt><dd>{{ [info.Account, info.AccountName].filter(Boolean).join('/') || '—' }}</dd></div>
                    </template>
                    <div v-if="canManageLicense || info.HID" class="is-wide"><dt>硬件指纹 HID</dt><dd><code>{{ info.HID || '—' }}</code></dd></div>
                    <div><dt>签发时间</dt><dd>{{ info.IssuedDate || '—' }}</dd></div>
                </dl>
                <p v-if="canManageLicense && !info.Account" class="mci-license-note"><el-icon><InfoFilled /></el-icon>签发文件未包含激活账号，可重新申请补全。</p>
            </section>
            <section class="mci-license-panel">
                <h3><el-icon><Cpu /></el-icon>在线 AI 授权<el-tag :type="info.OnlineAiLicensed === true ? 'success' : 'info'" size="small">{{ info.OnlineAiLicensed === true ? '已授权' : '未授权' }}</el-tag></h3>
                <dl class="mci-license-details is-single">
                    <div><dt>AI 产品版本</dt><dd>{{ aiProductLabel }}</dd></div>
                    <div v-if="canManageLicense || mainOsClient"><dt>当前 / 主租户</dt><dd>{{ currentOsClient || '—' }} / {{ mainOsClient || '—' }}</dd></div>
                    <div v-if="canManageLicense"><dt>技术支持到期</dt><dd>{{ formatLicenseExpiration(info.UpdateExpirationDate) }}</dd></div>
                    <div v-if="canManageLicense || info.LicenseVersion"><dt>License 格式</dt><dd>{{ info.LicenseVersion ? `v${info.LicenseVersion}` : '—' }}</dd></div>
                    <div><dt>授权组件版本</dt><dd>{{ info.LicenseProviderAssemblyVersion || '未登记' }}</dd></div>
                </dl>
            </section>
        </div>
    </section>
</template>

<script setup>
import { computed, useId } from 'vue';
import { Refresh, Document, Cpu, InfoFilled } from '@element-plus/icons-vue';
import { formatLicenseExpiration } from '@/utils/license-edition';
const props = defineProps({
    info: { type: Object, required: true },
    currentOsClient: String,
    mainOsClient: String,
    canManageLicense: Boolean,
    isCsWork: Boolean,
    verifying: Boolean
});
defineEmits(['refresh', 'apply']);
const artId = `license-${useId().replace(/[^a-z0-9-]/gi, '')}`;
const enterprise = computed(() => props.info.ProductType === 'Enterprise');
const aiProductLabel = computed(() => ({ Enterprise: '企业版 Enterprise', Personal: '个人版 Personal', OpenSource: '开源版 OpenSource' })[props.info.AiProductType] || props.info.AiProductType || '未登记');
</script>

<style scoped lang="scss">
.mci-license-summary { --mci-license-metal-high:#fff2ca; --mci-license-metal:#d9b56f; --mci-license-metal-low:#785126; --mci-license-face-high:#e3c17d; --mci-license-face-low:#8a5b2c; margin-bottom:24px; }
.mci-license-summary.is-personal { --mci-license-metal-high:#e8faff; --mci-license-metal:#8fceef; --mci-license-metal-low:#476da5; --mci-license-face-high:#729cca; --mci-license-face-low:#28497c; }
.mci-license-pass { position:relative; display:flex; min-height:306px; overflow:hidden; border:1px solid var(--mci-license-metal); border-radius:var(--mci-shape-card,22px); background:linear-gradient(112deg,#0c1728,#182536 65%,#0b1422); color:#fff; box-shadow:0 12px 32px #14223816; }
.is-personal .mci-license-pass { background:linear-gradient(112deg,#10253c,#263d64 65%,#122438); }
.mci-license-pass::after { content:''; position:absolute; width:800px; height:350px; right:-320px; top:-200px; border:1px solid var(--mci-license-metal); border-radius:50%; transform:rotate(24deg); box-shadow:0 8px 0 #d9b56f12,0 16px 0 #d9b56f0d,0 24px 0 #d9b56f09; opacity:.25; pointer-events:none; }
.mci-license-pass__content { position:relative; z-index:1; flex:1; padding:30px 36px; min-width:0; }
.mci-license-valid { display:inline-flex; gap:9px; align-items:center; color:#d5f8dc; font-size:13px; font-weight:600; background:#1d513f70; border:1px solid #7ad29a26; padding:5px 12px 5px 6px; border-radius:30px; }
.mci-license-valid > span { display:grid; place-items:center; background:#6dc585; color:#102f1c; width:23px; height:23px; border-radius:50%; font-weight:800; }
.mci-license-pass__title { display:flex; align-items:center; flex-wrap:wrap; gap:13px; margin:15px 0 8px; color:var(--mci-license-metal-high); }
.mci-license-pass__title h2 { margin:0; min-width:0; overflow-wrap:anywhere; font-size:clamp(26px,2.6vw,42px); line-height:1.25; letter-spacing:1px; font-weight:750; }
.mci-license-edition { margin-left:auto; white-space:nowrap; color:var(--mci-license-metal-high); border-left:1px solid var(--mci-license-metal); padding-left:20px; font-size:clamp(22px,2.1vw,36px); font-weight:700; letter-spacing:2px; }
.mci-license-pass__subtitle { color:#c6cfdb; margin:0; font-size:13px; line-height:1.7; }
.mci-license-metrics { display:flex; flex-wrap:wrap; gap:16px 28px; margin:23px 0; }
.mci-license-metrics > div { min-width:110px; }
.mci-license-metrics dt { color:#c7d0dd; font-size:12px; margin-bottom:7px; }
.mci-license-metrics dd { margin:0; font-size:19px; font-weight:600; overflow-wrap:anywhere; }
.mci-license-actions { display:flex; flex-wrap:wrap; gap:12px; }
.mci-license-actions .el-button { margin:0; height:42px; padding:0 22px; display:inline-flex; align-items:center; justify-content:center; gap:7px; border-radius:var(--mci-shape-button,9px); font-weight:600; transition:transform .18s,background .18s; }
.mci-license-actions .mci-license-refresh { color:#241c0e; background:linear-gradient(110deg,var(--mci-license-metal-high),var(--mci-license-metal)); border-color:var(--mci-license-metal); }
.is-personal .mci-license-actions .mci-license-refresh { color:#122844; }
.mci-license-actions .mci-license-renew { color:var(--mci-license-metal-high); background:#ffffff05; border-color:var(--mci-license-metal); }
.mci-license-actions .el-button:hover { transform:translateY(-1px); filter:brightness(1.09); }
.mci-license-actions .el-button:focus-visible { outline:2px solid white; outline-offset:3px; }
.mci-license-actions .el-button:active { transform:translateY(0); }
.mci-license-readonly { color:#c7d0dd; font-size:12px; }
.mci-license-art { position:relative; align-self:center; width:38%; max-width:440px; min-width:300px; padding:0 28px 0 0; pointer-events:none; }
.mci-license-art svg { display:block; width:100%; height:auto; }
.mci-license-art > span { position:absolute; right:8%; top:42%; font-size:10px; letter-spacing:3px; color:var(--mci-license-metal); writing-mode:vertical-rl; }
.mci-license-art small { font-size:7px; margin-top:12px; letter-spacing:2px; opacity:.65; }
.mci-license-panels { display:grid; grid-template-columns:minmax(0,1.55fr) minmax(0,1fr); gap:20px; margin-top:22px; }
.mci-license-panel { min-width:0; padding:22px; background:var(--mci-bg-elevated,var(--el-bg-color)); border:1px solid var(--el-border-color-light); border-radius:var(--mci-shape-card,18px); box-shadow:0 4px 20px #14223806; }
.mci-license-panel h3 { display:flex; flex-wrap:wrap; align-items:center; gap:10px; margin:0 0 18px; color:var(--el-text-color-primary); font-size:16px; font-weight:650; }
.mci-license-panel h3 > .el-icon { font-size:21px; color:var(--el-color-primary); }
.mci-license-panel h3 > span:not(.el-tag) { margin-left:auto; color:var(--el-text-color-regular); font-size:12px; letter-spacing:1px; font-weight:500; }
.mci-license-panel h3 .el-tag { margin-left:auto; }
.mci-license-details { display:grid; grid-template-columns:1fr 1fr; margin:0; border-top:1px solid var(--el-border-color-lighter); }
.mci-license-details > div { display:grid; grid-template-columns:100px minmax(0,1fr); padding:13px 8px; gap:9px; border-bottom:1px solid var(--el-border-color-lighter); font-size:13px; line-height:1.6; }
.mci-license-details dt { color:var(--el-text-color-regular); }
.mci-license-details dd { margin:0; color:var(--el-text-color-primary); overflow-wrap:anywhere; }
.mci-license-details .is-wide { grid-column:1/-1; }
.mci-license-details.is-single { grid-template-columns:1fr; }
.mci-license-details.is-single > div { grid-template-columns:116px minmax(0,1fr); }
.mci-license-details code { color:inherit; font-family:var(--el-font-family); }
.mci-license-note { display:flex; align-items:center; gap:8px; margin:14px 0 0; padding:10px 12px; border-radius:8px; color:var(--el-color-warning-dark-2); background:var(--el-color-warning-light-9); font-size:12px; line-height:1.6; }
@media(max-width:1100px) { .mci-license-pass__content{padding:28px;} .mci-license-art{min-width:260px;width:33%;padding-right:12px;} .mci-license-panels{grid-template-columns:1fr;} }
@media(max-width:680px) { .mci-license-pass{min-height:0;} .mci-license-pass__content{padding:23px 20px;} .mci-license-art{position:absolute;width:155px;min-width:0;right:-24px;top:2px;opacity:.22;} .mci-license-pass__title{position:relative;gap:9px;} .mci-license-pass__title > span{font-size:19px;} .mci-license-pass__title b{display:none;} .mci-license-pass__subtitle{max-width:240px;} .mci-license-metrics{gap:18px 22px;margin:22px 0;} .mci-license-metrics > div{min-width:100px;} .mci-license-metrics dd{font-size:16px;} .mci-license-actions .el-button{padding:0 16px;} .mci-license-panel{padding:18px 16px;} .mci-license-details{grid-template-columns:1fr;} .mci-license-panel h3 > span:not(.el-tag){display:none;} }
</style>
