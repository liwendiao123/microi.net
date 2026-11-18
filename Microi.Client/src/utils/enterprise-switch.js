const switchValue = /^[A-Za-z0-9_-]{43}$/;

function base64Url(bytes) {
    return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export async function createEnterpriseSwitchProof() {
    const verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)));
    const state = base64Url(crypto.getRandomValues(new Uint8Array(32)));
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    return { verifier, state, challenge: base64Url(new Uint8Array(digest)) };
}

export function enterpriseSwitchUrl(grant, stage) {
    if (grant?.Stage !== stage || !switchValue.test(grant.Code) || (stage !== 'begin' && !switchValue.test(grant.State)))
        throw new Error('系统切换未返回有效授权码。');
    const url = new URL(grant.Url);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
        throw new Error('系统访问地址配置无效。');
    const parameters = new URLSearchParams({ stage, code: grant.Code });
    if (stage === 'redeem') parameters.set('state', grant.State);
    url.hash = `/enterprise-switch?${parameters.toString()}`;
    return url.href;
}

export function enterpriseSwitchInput(parameters) {
    const { stage, code, state } = parameters;
    if (!['begin', 'authorize', 'redeem'].includes(stage) || !switchValue.test(code)
        || (stage === 'redeem' && !switchValue.test(state)))
        throw new Error('切换请求已失效，请返回原系统重新发起。');
    return { stage, code, state };
}
