import { runV8ButtonVisibilityCodeAsync } from '../../utils/v8-button-visibility.js';

export const RECORD_ACTIVITY_KINDS = ['DataLog', 'DataComment', 'DataVersion'];
const tableFor = host => host.CurrentDiyTableModel || host.DiyTableModel || {};
const enabled = value => value === true || Number(value) === 1;
const eventCode = (host, kind, phase) => String(tableFor(host)[kind + phase + 'V8'] || '').trim();
const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));

function identity(host) {
    const token = host.DiyCommon?.getToken?.() || '', tenant = host.DiyCommon?.GetOsClient?.(), userId = host.GetCurrentUser?.Id;
    const claims = host.DiyCommon?.DecodeJwtPayload?.(token);
    const sameActor = String(claims?.UserId || '') === String(userId || '')
        && String(claims?.OsClient || '').toLowerCase() === String(tenant || '').toLowerCase();
    const session = sameActor && claims?.MicroiSessionId ? claims.MicroiSessionId : token;
    return JSON.stringify([host.DiyCommon?.GetApiBase?.(), host.DiyCommon?.GetOsClient?.(), host.GetCurrentUser?.Id,
        session,
        host.TableId, host.TableName, host.TableRowId, host.SysMenuId || host.SysMenuModel?.Id,
        host._v8FormGeneration, host.FormRelatedGeneration, host._sysMenuCloseGeneration]);
}

export function createRecordActivityPlan(host, { action, rowId, formData = {}, dataLog, comment, requestId = '' }) {
    const table = tableFor(host);
    const capturedIdentity = identity(host), capturedForm = host.FormDiyTableModel;
    const activity = {
        Kind: '', Action: action === 'Insert' ? 'Add' : action,
        ParentTableId: String(table.Id || host.TableId || ''),
        ParentTableName: String(table.Name || host.TableName || ''),
        ParentRecordId: String(rowId || formData.Id || ''), RequestId: String(requestId || '')
    };
    const drafts = [];
    if (comment) {
        drafts.push({ Kind: 'DataComment', Form: clone(comment), Activity: { ...activity, Kind: 'DataComment', Action: 'Comment' } });
    } else {
        let changes = dataLog;
        if (typeof changes === 'string') { try { changes = JSON.parse(changes); } catch { changes = []; } }
        if (enabled(table.EnableDataLog) && ['Update', 'Restore'].includes(activity.Action) && Array.isArray(changes) && changes.length) {
            drafts.push({ Kind: 'DataLog', Form: { Content: JSON.stringify(changes), Title: '' }, Activity: { ...activity, Kind: 'DataLog' } });
        }
        if (enabled(table.EnableDataVersion)) {
            // 仅供客户端预览/校验，版本 Data 最终由服务端真实持久行生成，不上传客户端快照。
            drafts.push({ Kind: 'DataVersion', Form: { Data: JSON.stringify(formData), Remark: '' }, Activity: { ...activity, Kind: 'DataVersion' } });
        }
    }
    return {
        drafts,
        completedReceipts: new Set(),
        current: () => !host._isDestroyed && identity(host) === capturedIdentity
            && (!capturedForm || host.FormDiyTableModel === capturedForm)
    };
}

export function hasRecordActivityEvents(host, plan, phase) {
    return host.LoadMode !== 'Design' && plan.drafts.some(draft => eventCode(host, draft.Kind, phase));
}

async function execute(host, draft, phase) {
    const code = eventCode(host, draft.Kind, phase);
    if (!code) return { Code: 1 };
    const V8 = await host.DiyCommon.InitV8Code({}, host.$router);
    host.SetV8DefaultValue?.(V8);
    V8.EventName = draft.Kind + phase;
    V8.Form = draft.Form;
    V8.Activity = { ...draft.Activity };
    V8.OldForm = {};
    V8.Param = { Activity: clone(draft.Activity), Form: clone(draft.Form) };
    V8.Result = undefined;
    const returned = await runV8ButtonVisibilityCodeAsync(code, { V8, self: host, row: draft.Form });
    if (phase === 'BeforeClient') {
        if (!V8.Form || typeof V8.Form !== 'object' || Array.isArray(V8.Form)) return { Code: 0, Msg: '活动提交前事件的 Form 必须是对象。' };
        draft.Form = V8.Form;
    }
    const value = V8.Result !== undefined ? V8.Result : returned;
    if (value === false) return { Code: 0, Msg: '事件已阻止本次操作。' };
    if (value && typeof value === 'object' && value.Code !== undefined) return value;
    return { Code: 1 };
}

export async function runRecordActivityBefore(host, plan) {
    if (host.LoadMode === 'Design') return { Code: 1 };
    for (const draft of plan.drafts) {
        if (!plan.current()) return { Code: 0, _StaleRecordActivity: true };
        try {
            const result = await execute(host, draft, 'BeforeClient');
            if (!plan.current()) return { Code: 0, _StaleRecordActivity: true };
            if (Number(result.Code) !== 1) return result;
        } catch (error) {
            return { Code: 0, Msg: '执行活动提交前事件失败：' + (error?.message || String(error)) };
        }
    }
    return { Code: 1 };
}

export function applyRecordActivityDrafts(plan, param) {
    const activityData = {};
    for (const draft of plan.drafts) {
        if (draft.Kind === 'DataComment') {
            param.Content = draft.Form.Content;
            if (draft.Form.ParentCommentId) param.ParentCommentId = draft.Form.ParentCommentId;
            else delete param.ParentCommentId;
        } else if (draft.Kind === 'DataLog') {
            const content = typeof draft.Form.Content === 'string' ? JSON.parse(draft.Form.Content) : draft.Form.Content;
            if (!Array.isArray(content)) throw new Error('数据日志 Content 必须是字段变更数组。');
            param._DataLog = JSON.stringify(content);
            if (draft.Form.Title) {
                activityData.DataLog = { Title: String(draft.Form.Title) };
            }
        } else if (draft.Kind === 'DataVersion' && draft.Form.Remark) {
            activityData.DataVersion = { Remark: String(draft.Form.Remark) };
        }
    }
    if (Object.keys(activityData).length) param._ActivityData = activityData;
    else delete param._ActivityData;
    return param;
}

export async function runRecordActivityAfter(host, plan, result) {
    // 服务端只回传实际新写入项的元数据。幂等重放、无变化、失败及旧响应不执行后置事件。
    if (host.LoadMode === 'Design' || Number(result?.Code) !== 1 || !plan.current()) return;
    if (!Array.isArray(result.DataAppend?.RecordActivities)) {
        if (hasRecordActivityEvents(host, plan, 'AfterClient')) host.DiyCommon.Tips('数据已提交，但服务器未返回活动事件回执，后置事件未执行；请检查后端版本。', false);
        return;
    }
    const seen = plan.completedReceipts, failures = [];
    for (const receipt of result.DataAppend.RecordActivities) {
        if (!plan.current()) break;
        const draft = plan.drafts.find(item => item.Kind === receipt.Kind && item.Activity.Action === receipt.Action
            && item.Activity.ParentTableId === String(receipt.ParentTableId || '')
            && item.Activity.ParentTableName.toLowerCase() === String(receipt.ParentTableName || '').toLowerCase()
            && (!item.Activity.RequestId || item.Activity.RequestId === String(receipt.RequestId || ''))
            && (item.Activity.ParentRecordId === String(receipt.ParentRecordId || '')
                || (item.Activity.Action === 'Add' && String(result.Data?.Id || '') === String(receipt.ParentRecordId || ''))));
        if (!draft || !receipt.Id || !eventCode(host, draft.Kind, 'AfterClient')) continue;
        const key = JSON.stringify([receipt.Kind, receipt.Id, receipt.ParentRecordId]);
        if (seen.has(key)) continue;
        seen.add(key);
        const afterDraft = { Kind: draft.Kind, Form: { ...clone(draft.Form), Id: receipt.Id }, Activity: {
            Kind: receipt.Kind, Action: receipt.Action, ParentTableId: receipt.ParentTableId,
            ParentTableName: receipt.ParentTableName, ParentRecordId: receipt.ParentRecordId, RequestId: receipt.RequestId || ''
        } };
        try {
            const after = await execute(host, afterDraft, 'AfterClient');
            if (Number(after.Code) !== 1) failures.push(after.Msg || `${draft.Kind} 后置事件未完成。`);
        } catch (error) { failures.push(error?.message || String(error)); }
    }
    if (failures.length && plan.current()) host.DiyCommon.Tips('数据已提交，后续事件执行失败：' + failures.join('；'), false);
}

export const recordActivityV8Mixin = { methods: {
    CreateRecordActivityPlan(options) { return createRecordActivityPlan(this, options); },
    HasRecordActivityEvents(plan, phase) { return hasRecordActivityEvents(this, plan, phase); },
    RunRecordActivityBefore(plan) { return runRecordActivityBefore(this, plan); },
    ApplyRecordActivityDrafts(plan, param) { return applyRecordActivityDrafts(plan, param); },
    RunRecordActivityAfter(plan, result) { return runRecordActivityAfter(this, plan, result); }
} };
