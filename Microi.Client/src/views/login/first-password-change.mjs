// The opaque challenge and passwords remain in this closure; never persist them.
export const FIRST_PASSWORD_CHANGE_CODE = 1008;
const FIXED_ENDPOINT = '/apiengine/platform-first-password-change';

export function readFirstPasswordChallenge(result, now = Date.now()) {
    if (result?.Code !== FIRST_PASSWORD_CHANGE_CODE) return null;
    const value = result.DataAppend;
    if (!value || value.ReasonCode !== 'FirstPasswordChangeRequired'
        || value.CompleteApiEngineKey !== 'platform-first-password-change'
        || typeof value.Challenge !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value.Challenge)
        || !Number.isFinite(Date.parse(value.ExpiresAt)) || Date.parse(value.ExpiresAt) <= now)
        throw new Error('改密验证已过期或协议不完整，请重新登录。');
    const p = value.PasswordPolicy || {};
    return Object.freeze({ challenge: value.Challenge, expiresAt: Date.parse(value.ExpiresAt),
        policy: Object.freeze({ MinimumLength: p.MinimumLength, MaximumLength: p.MaximumLength,
            RequireNumber: p.RequireNumber === true, RequireUpperAndLower: p.RequireUpperAndLower === true,
            RequireSpecial: p.RequireSpecial === true }) });
}

export function passwordPolicyHint(policy) {
    const parts = [];
    if (Number.isInteger(policy.MinimumLength) && policy.MinimumLength > 0) parts.push(`至少${policy.MinimumLength}位`);
    if (Number.isInteger(policy.MaximumLength) && policy.MaximumLength > 0) parts.push(`最多${policy.MaximumLength}位`);
    if (policy.RequireNumber) parts.push('包含数字');
    if (policy.RequireUpperAndLower) parts.push('同时包含大写和小写英文字母');
    if (policy.RequireSpecial) parts.push('包含特殊符号');
    return parts.join('，') || '新密码需符合当前系统密码策略。';
}

export function createFirstPasswordChangeFlow({ result, post, newRequestId, now = Date.now, changed = () => {} }) {
    const challenge = readFirstPasswordChallenge(result, now());
    if (!challenge || typeof post !== 'function' || typeof newRequestId !== 'function') throw new Error('首次改密初始化失败。');
    let requestId = null, phase = 'Ready', message = '', disposed = false;
    function emit(next, text) { if (!disposed) { phase = next; message = text; changed(snapshot()); } }
    function snapshot() { return Object.freeze({ phase, message, policy: challenge.policy, expiresAt: challenge.expiresAt }); }
    function finish(reply) {
        if (disposed) return false;
        if (reply?.Code === 1 && reply.Data?.ReauthenticationRequired === true) {
            emit('Succeeded', '密码已更新，请使用新密码重新登录。'); return true;
        }
        // Once a Complete has been sent, even Code0 is terminal for this flow: no new payload/ID replay.
        emit(reply?.Code === 0 ? 'Rejected' : 'Unknown', reply?.Msg || '暂未确认改密结果，请查询原请求。');
        return false;
    }
    return Object.freeze({
        snapshot,
        async complete(password, confirmation) {
            if (disposed || phase !== 'Ready') throw new Error('本请求已经提交，请查询原结果或重新登录。');
            if (now() >= challenge.expiresAt) { emit('Expired', '验证已过期，请重新登录。'); return false; }
            if (typeof password !== 'string' || !password.trim() || password.length > 200 || password !== confirmation)
                throw new Error('请输入200位以内的新密码，两次输入必须完全一致。');
            requestId = newRequestId();
            if (typeof requestId !== 'string' || !/^[A-Za-z0-9-]{16,64}$/.test(requestId)) throw new Error('改密请求编号生成失败。');
            emit('Submitting', '正在保存新密码…');
            try { return finish(await post(FIXED_ENDPOINT, { Action: 'Complete', Challenge: challenge.challenge,
                RequestId: requestId, NewPassword: password, ConfirmPassword: confirmation })); }
            catch { emit('Unknown', '连接中断，尚未确认改密结果。请查询原请求，不能重复提交。'); return false; }
            // password/confirmation are never retained by the state object.
        },
        async inspect() {
            if (disposed || phase !== 'Unknown' || !requestId) throw new Error('当前没有需要查询的改密请求。');
            emit('Inspecting', '正在查询原改密结果…');
            try { return finish(await post(FIXED_ENDPOINT, { Action: 'Inspect', Challenge: challenge.challenge, RequestId: requestId })); }
            catch { emit('Unknown', '暂时无法确认原请求，请稍后查询或重新验证登录身份。'); return false; }
        },
        dispose() { disposed = true; phase = 'Disposed'; message = ''; requestId = null; }
    });
}
