<template>
  <div class="mci-license-files" data-mci-ui-root="license-files">
    <section class="mci-license-panel">
      <div class="mci-license-heading">
        <div><h2>生成部署授权文件</h2><p>复制客户服务器「授权管理」中的 HID，生成文件后前往客户服务器上传部署。</p></div>
        <span class="mci-license-edition">{{ capabilities.ProductType === 'Enterprise' ? '企业版' : '个人版' }}</span>
      </div>
      <p class="mci-license-note">账号：{{ capabilities.Account }} · 权益到期：{{ capabilities.LicenseExpirationDate || '永久有效' }}。授权期限不能超过账号权益。</p>
      <form class="mci-license-form" @submit.prevent="generate">
        <label class="mci-license-wide">硬件指纹 HID<input v-model.trim="form.HID" required maxlength="50" placeholder="粘贴客户服务器的完整 HID" autocomplete="off" /></label>
        <label>公司名称<input v-model.trim="form.Company" required maxlength="50" autocomplete="organization" /></label>
        <label>联系人<input v-model.trim="form.Name" required maxlength="50" autocomplete="name" /></label>
        <label>联系电话<input v-model.trim="form.Phone" required maxlength="50" type="tel" autocomplete="tel" /></label>
        <label>授权版本<select v-model="form.ProductType"><option v-if="capabilities.ProductType === 'Enterprise'" value="Enterprise">企业版 Enterprise</option><option value="Personal">个人版 Personal</option></select></label>
        <div class="mci-license-runtime-expiration">
          <label>系统授权到期（本地时间）<input v-model="form.ExpirationDate" :disabled="canChoosePermanent && permanent" type="datetime-local" /><small>留空使用账号权益到期时间。</small></label>
          <label v-if="canChoosePermanent" class="mci-license-permanent"><input v-model="permanent" type="checkbox" />永久</label>
        </div>
        <label>更新服务到期（本地时间）<input v-model="form.UpdateExpirationDate" type="datetime-local" /><small>留空默认一年，且不超过系统授权期限。</small></label>
        <label class="mci-license-wide">当前账号密码<input v-model="password" type="password" required maxlength="512" autocomplete="current-password" placeholder="验证当前授权账号，签发后清除" /></label>
        <div v-if="captchaRequired" class="mci-license-wide mci-license-captcha">
          <label>验证码<input v-model.trim="captchaValue" required maxlength="6" inputmode="numeric" /></label>
          <button type="button" class="mci-license-secondary" :disabled="captchaLoading || submitting" @click="loadCaptcha"><img v-if="captchaImage" :src="captchaImage" alt="授权申请验证码，点击刷新" /><span v-else>获取验证码</span></button>
        </div>
        <label class="mci-license-wide">备注<textarea v-model.trim="form.Remark" maxlength="2000" rows="2" /></label>
        <p v-if="error" class="mci-license-message is-error mci-license-wide" role="alert">{{ error }}</p>
        <p v-if="success" class="mci-license-message mci-license-wide" role="status">{{ success }}</p>
        <div class="mci-license-wide mci-license-actions">
          <button class="mci-license-primary" type="submit" :disabled="submitting || !captchaResolved" :aria-busy="submitting">↓ {{ submitting ? '正在签发，请稍候…' : '生成并下载 License' }}</button>
          <button v-if="!captchaResolved" class="mci-license-secondary" type="button" :disabled="captchaLoading" @click="loadCaptcha">重新读取验证码策略</button>
          <small>文件固定为 microi.net.lic，客户服务器验证签名、有效期和 HID 后生效。</small>
        </div>
      </form>
    </section>
    <section class="mci-license-panel">
      <div class="mci-license-heading"><div><h2>生成与授权历史</h2><p>每个 HID 保留当前授权记录；同一 HID 重新生成会更新该记录和文件。</p></div><button class="mci-license-secondary" type="button" :disabled="historyLoading || submitting" @click="loadHistory(page)">↻ 刷新历史</button></div>
      <div v-if="historyLoading" class="mci-license-skeleton" role="status" aria-label="正在读取授权历史"><div v-for="item in 3" :key="item"></div></div>
      <p v-else-if="historyError" class="mci-license-message is-error" role="alert">{{ historyError }}</p>
      <div v-else-if="records.length" class="mci-license-history">
        <article v-for="record in records" :key="record.Id">
          <div class="mci-license-record-title"><strong>{{ record.Company || record.Name }}</strong><span>{{ recordStatus(record) }}</span></div>
          <dl><div><dt>硬件指纹 HID</dt><dd>{{ record.HID }}</dd></div><div><dt>授权版本</dt><dd>{{ record.ProductType === 'Enterprise' ? '企业版' : record.ProductType === 'Personal' ? '个人版' : record.ProductType }}</dd></div><div><dt>系统授权到期（UTC）</dt><dd>{{ formatLicenseExpiration(record.ExpirationDate) }}</dd></div><div><dt>更新服务到期（UTC）</dt><dd>{{ record.UpdateExpirationDate || '—' }}</dd></div><div><dt>最近签发 / 更新时间</dt><dd>{{ record.UpdateTime || record.CreateTime || '—' }}</dd></div></dl>
          <button type="button" class="mci-license-secondary" :disabled="recordStatus(record) !== '已授权' || !!downloading || submitting" @click="downloadRecord(record)">{{ downloading === record.Id ? '正在下载…' : '↓ 下载 License 文件' }}</button>
        </article>
      </div>
      <p v-else class="mci-license-empty">还没有授权记录。填写上方信息，生成第一份部署授权。</p>
      <div v-if="total > 20" class="mci-license-pagination"><button class="mci-license-secondary" :disabled="historyLoading || page <= 1" @click="loadHistory(page - 1)">上一页</button><span>{{ page }} / {{ Math.ceil(total / 20) }}</span><button class="mci-license-secondary" :disabled="historyLoading || page * 20 >= total" @click="loadHistory(page + 1)">下一页</button></div>
    </section>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import { canChoosePermanentLicense, downloadLicenseContent, formatLicenseExpiration, licenseRecordStatus, permanentLicenseExpiration, toLicenseUtc } from '../utils/license-files.js'

const props = defineProps({
  capabilities: { type: Object, required: true },
  request: { type: Function, required: true },
  publicRequest: { type: Function, required: true }
})
const emit = defineEmits(['refresh-access'])
const form = reactive({ HID: '', Company: '', Name: props.capabilities.Name || '', Phone: props.capabilities.Phone || '', ProductType: props.capabilities.ProductType, ExpirationDate: '', UpdateExpirationDate: '', Remark: '' })
const permanent = ref(false)
const canChoosePermanent = computed(() => canChoosePermanentLicense(props.capabilities))
const password = ref(''), captchaValue = ref(''), captchaId = ref(''), captchaImage = ref('')
const captchaRequired = ref(false), captchaResolved = ref(false), captchaLoading = ref(false)
const submitting = ref(false), error = ref(''), success = ref(''), records = ref([])
const historyLoading = ref(false), historyError = ref(''), downloading = ref(''), page = ref(1), total = ref(0)
const recordStatus = licenseRecordStatus
let alive = true, historyGeneration = 0, captchaGeneration = 0

async function loadCaptcha() {
  const generation = ++captchaGeneration
  captchaLoading.value = true
  captchaResolved.value = false
  captchaValue.value = ''
  try {
    const data = await props.publicRequest('GetCaptcha')
    if (!alive || generation !== captchaGeneration) return
    captchaRequired.value = data.CaptchaRequired !== false
    captchaId.value = captchaRequired.value ? data.CaptchaId || '' : ''
    captchaImage.value = captchaRequired.value && data.Image ? `data:image/gif;base64,${data.Image}` : ''
    if (captchaRequired.value && (!captchaId.value || !captchaImage.value)) throw new Error('验证码读取失败，请刷新后重试。')
    captchaResolved.value = true
  } catch (failure) {
    if (alive && generation === captchaGeneration) error.value = failure.message
  } finally {
    if (alive && generation === captchaGeneration) captchaLoading.value = false
  }
}

async function loadHistory(nextPage = 1) {
  const generation = ++historyGeneration
  historyLoading.value = true
  historyError.value = ''
  try {
    const data = await props.request('official_account_licenses', { PageIndex: nextPage })
    if (!alive || generation !== historyGeneration) return
    records.value = data.Records || []
    total.value = Number(data.Total || 0)
    page.value = nextPage
  } catch (failure) {
    if (alive && generation === historyGeneration) historyError.value = failure.message
  } finally {
    if (alive && generation === historyGeneration) historyLoading.value = false
  }
}

async function generate() {
  if (submitting.value || !captchaResolved.value || !alive) return
  submitting.value = true
  error.value = ''
  success.value = ''
  try {
    const input = { ...form, Account: props.capabilities.Account, Password: password.value,
      ExpirationDate: canChoosePermanent.value && permanent.value ? permanentLicenseExpiration : toLicenseUtc(form.ExpirationDate),
      UpdateExpirationDate: toLicenseUtc(form.UpdateExpirationDate) }
    if (captchaRequired.value) Object.assign(input, { CaptchaId: captchaId.value, CaptchaValue: captchaValue.value })
    const data = await props.publicRequest('Apply', input)
    if (!alive) return
    if (!data.LicenseContent || data.Status !== 'Issued') throw new Error('申请已受理，但尚未自动签发。请核对账号权益和授权历史。')
    downloadLicenseContent(data.LicenseContent)
    success.value = 'License 已签发并发起下载。请到客户服务器的「授权管理」上传该文件。'
    await loadHistory()
  } catch (failure) {
    if (alive) {
      error.value = `${failure.message} 如请求超时或结果未知，请先刷新历史核对签发结果。`
      await loadHistory()
    }
  } finally {
    password.value = ''
    if (alive) {
      submitting.value = false
      void loadCaptcha()
      emit('refresh-access')
    }
  }
}

async function downloadRecord(record) {
  if (downloading.value || submitting.value) return
  downloading.value = record.Id
  error.value = ''
  try {
    const data = await props.request('official_account_licenses', { Action: 'Download', RecordId: record.Id })
    if (alive) downloadLicenseContent(data.LicenseContent)
  } catch (failure) {
    if (alive) { error.value = failure.message; emit('refresh-access') }
  } finally {
    if (alive) downloading.value = ''
  }
}

onMounted(() => { void loadCaptcha(); void loadHistory() })
onUnmounted(() => { alive = false; historyGeneration++; captchaGeneration++; password.value = ''; records.value = [] })
</script>

<style scoped>
.mci-license-files { display: grid; gap: 18px; color: var(--portal-text, var(--vp-c-text-1)); }
.mci-license-panel { padding: 24px; border: 1px solid var(--portal-line, var(--vp-c-divider)); border-radius: var(--mci-radius-lg, 8px); background: var(--portal-surface, var(--vp-c-bg)); }
.mci-license-heading, .mci-license-actions, .mci-license-record-title, .mci-license-pagination { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.mci-license-heading h2 { margin: 0; border: 0; padding: 0; font-size: 19px; }
.mci-license-heading p, .mci-license-note, .mci-license-actions small, .mci-license-form small { color: var(--portal-muted, var(--vp-c-text-2)); font-size: 12px; line-height: 1.7; }
.mci-license-note { margin: 16px 0 22px; }
.mci-license-edition { padding: 5px 10px; border: 1px solid var(--portal-line, var(--vp-c-divider)); border-radius: var(--mci-radius-sm, 4px); font-size: 12px; }
.mci-license-form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px 20px; }
.mci-license-form label { display: grid; align-content: start; gap: 7px; font-size: 13px; font-weight: 500; }
.mci-license-wide { grid-column: 1 / -1; }
.mci-license-form input, .mci-license-form select, .mci-license-form textarea { width: 100%; min-width: 0; box-sizing: border-box; min-height: 42px; padding: 10px 12px; border: 1px solid var(--portal-line, var(--vp-c-divider)); border-radius: var(--mci-radius-md, 6px); background: var(--portal-bg, var(--vp-c-bg-alt)); color: var(--portal-text, var(--vp-c-text-1)); font: inherit; }
.mci-license-form input:focus-visible, .mci-license-form select:focus-visible, .mci-license-form textarea:focus-visible, .mci-license-files button:focus-visible { outline: 2px solid var(--vp-c-brand-1); outline-offset: 3px; }
.mci-license-form .mci-license-permanent { display: flex; align-items: center; margin-top: 6px; }
.mci-license-form .mci-license-permanent input { width: 16px; min-height: 16px; padding: 0; }
.mci-license-primary, .mci-license-secondary { display: inline-flex; align-items: center; justify-content: center; min-height: 42px; padding: 10px 16px; border: 1px solid var(--portal-line, var(--vp-c-divider)); border-radius: var(--mci-radius-md, 6px); color: var(--portal-text, var(--vp-c-text-1)); background: var(--portal-bg, var(--vp-c-bg-alt)); font: inherit; font-size: 13px; cursor: pointer; line-height: 1.2; }
.mci-license-primary { background: var(--vp-button-brand-bg, var(--vp-c-brand-3)); color: var(--vp-button-brand-text, #fff); border-color: var(--vp-button-brand-bg, var(--vp-c-brand-3)); }
.mci-license-primary:hover { background: var(--vp-button-brand-hover-bg, var(--vp-c-brand-3)); border-color: var(--vp-button-brand-hover-bg, var(--vp-c-brand-3)); color: var(--vp-button-brand-hover-text, var(--vp-button-brand-text, #fff)); }
.mci-license-secondary:hover { background: var(--vp-c-default-soft); color: var(--portal-text, var(--vp-c-text-1)); }
.mci-license-files button:disabled { opacity: .55; cursor: not-allowed; }
.mci-license-actions { justify-content: flex-start; }
.mci-license-message { margin: 0; padding: 12px; border: 1px solid var(--portal-line, var(--vp-c-divider)); border-radius: var(--mci-radius-md, 6px); background: var(--vp-c-tip-soft); font-size: 13px; overflow-wrap: anywhere; }
.mci-license-message.is-error { color: var(--vp-c-danger-1); background: var(--vp-c-danger-soft); }
.mci-license-captcha { display: flex; align-items: end; gap: 12px; }
.mci-license-captcha label { flex: 1; }
.mci-license-captcha img { width: 120px; height: 40px; object-fit: contain; }
.mci-license-history { display: grid; gap: 14px; margin-top: 20px; }
.mci-license-history article { padding: 16px; border: 1px solid var(--portal-line, var(--vp-c-divider)); border-radius: var(--mci-radius-md, 6px); }
.mci-license-record-title span, .mci-license-history dt { color: var(--portal-muted, var(--vp-c-text-2)); font-size: 12px; }
.mci-license-history dl { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin: 16px 0; }
.mci-license-history dd { margin: 4px 0 0; overflow-wrap: anywhere; font-size: 13px; }
.mci-license-empty { padding: 30px 0; text-align: center; color: var(--portal-muted, var(--vp-c-text-2)); }
.mci-license-pagination { justify-content: center; padding-top: 20px; font-size: 13px; }
.mci-license-skeleton { display: grid; gap: 12px; margin-top: 20px; }
.mci-license-skeleton div { height: 80px; border-radius: var(--mci-radius-md, 6px); background: var(--vp-c-default-soft); }
@media (max-width: 760px) {
  .mci-license-panel { padding: 18px; }
  .mci-license-form, .mci-license-history dl { grid-template-columns: 1fr; }
  .mci-license-files button, .mci-license-form input, .mci-license-form select { min-height: 44px; }
  .mci-license-captcha img { width: 100px; }
}
</style>
