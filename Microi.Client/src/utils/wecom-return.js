// 路由和埋点初始化前清除一次性票据，内存里只留一次领取机会。
export function takeWeComReturn(browser) {
    if (!browser?.location?.hash?.startsWith("#/login?wecomReturn=")) return null;
    const query = new URLSearchParams(browser.location.hash.slice(8));
    browser.history.replaceState(browser.history.state, "", browser.location.pathname + "#/login");
    const key = "microi.wecom.login";
    try {
        const pending = JSON.parse(browser.sessionStorage.getItem(key) || "null");
        if (!pending || !pending.nonce || pending.nonce !== query.get("wecomReturn") || pending.expires <= Date.now())
            throw new Error();
        browser.sessionStorage.removeItem(key);
        return { osClient: pending.osClient, redirect: pending.redirect, ticket: query.get("wecomTicket"), error: query.get("wecomError") };
    } catch {
        return { error: "本次企微登录已失效，请从当前页面重新发起。" };
    }
}

let pendingReturn = takeWeComReturn(globalThis.window);
export function consumeWeComReturn() {
    const value = pendingReturn;
    pendingReturn = null;
    return value;
}
