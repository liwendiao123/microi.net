import sha256 from 'crypto-js/sha256.js';
import base64 from 'crypto-js/enc-base64.js';

const switchValue = /^[A-Za-z0-9_-]{43}$/;

function isSwitchValue(value) {
    return typeof value === 'string' && value.length === 43 && switchValue.test(value);
}

function toBase64Url(encoded) {
    return encoded.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function base64Url(bytes) {
    return toBase64Url(btoa(String.fromCharCode(...bytes)));
}

export async function createEnterpriseSwitchProof() {
    const browserCrypto = globalThis.crypto;
    if (!browserCrypto?.getRandomValues) throw new Error('当前浏览器无法生成安全随机数，请使用更新的浏览器。');
    const verifier = base64Url(browserCrypto.getRandomValues(new Uint8Array(32)));
    const state = base64Url(browserCrypto.getRandomValues(new Uint8Array(32)));
    // 普通 HTTP 下仍使用浏览器安全随机数，仅由已有摘要库提供相同的 PKCE S256。
    const challenge = browserCrypto.subtle
        ? base64Url(new Uint8Array(await browserCrypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
        : toBase64Url(base64.stringify(sha256(verifier)));
    return { verifier, state, challenge };
}

export function enterpriseSwitchUrl(grant, stage) {
    if (grant?.Stage !== stage || !isSwitchValue(grant.Code) || (stage !== 'begin' && !isSwitchValue(grant.State)))
        throw new Error('系统切换未返回有效授权码。');
    if (typeof grant.Url !== 'string' || !/^https?:\/\/[^/\\?#@\s]+(?:\/[^\\?#\s]*)?$/i.test(grant.Url))
        throw new Error('系统访问地址配置无效。');
    const url = new URL(grant.Url);
    if (url.port === '0')
        throw new Error('系统访问地址配置无效。');
    const parameters = new URLSearchParams({ stage, code: grant.Code });
    if (stage === 'redeem') parameters.set('state', grant.State);
    url.hash = `/enterprise-switch?${parameters.toString()}`;
    return url.href;
}

export function enterpriseSwitchInput(parameters) {
    const { stage, code, state } = parameters;
    if (!['begin', 'authorize', 'redeem'].includes(stage) || !isSwitchValue(code)
        || (stage === 'redeem' && !isSwitchValue(state)))
        throw new Error('切换请求已失效，请返回原系统重新发起。');
    return { stage, code, state };
}
