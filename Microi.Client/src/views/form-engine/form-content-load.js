function contentIdentity(vm) {
    const api = vm.DiyCommon;
    const tenant = api?.GetOsClient?.() || '';
    const userId = vm.GetCurrentUser?.Id || vm.diyStore?.GetCurrentUser?.Id || '';
    const token = api?.getToken?.() || vm.diyStore?.Token || '';
    const claims = api?.DecodeJwtPayload?.(token);
    // 仅用于本地归属比较，不作鉴权。原生续签保留 SessionId，不应让健康表单永久等待。
    const sameActor = String(claims?.UserId || '') === String(userId)
        && String(claims?.OsClient || '').toLowerCase() === String(tenant).toLowerCase();
    const session = sameActor && claims?.MicroiSessionId ? claims.MicroiSessionId : token;
    return JSON.stringify([
        api?.GetApiBase?.() || '', tenant, api?.GetCurrentLang?.(),
        vm.TableId || '', vm.TableName || '', vm.TableRowId || '', vm.SysMenuId || '',
        // 会话和父子授权仅作内存归属比较，不写DOM、配置、报告或异常。
        userId, session, vm.TableChildAuth || null
    ]);
}

export function cancelFormContentLoad(vm) {
    vm.FormLoadGeneration = (Number(vm.FormLoadGeneration) || 0) + 1;
    vm._formContentAbortController?.abort();
    vm._formContentAbortController = null;
    vm._formBannerChildMetadata?.clear();
    vm._formBannerChildMetadata = null;
}

// 就绪、失败、取消是不同状态；切记录同步取消上一条详情读取，并使已在执行的回调失效。
export function beginFormContentLoad(vm, callback) {
    cancelFormContentLoad(vm);
    const controller = new AbortController();
    vm._formContentAbortController = controller;
    const generation = vm.FormLoadGeneration;
    const identity = contentIdentity(vm);
    vm.FormLoadError = '';
    vm.GetDiyTableRowModelFinish = false;
    let failed = false;
    const current = () => generation === vm.FormLoadGeneration && identity === contentIdentity(vm);
    return {
        current,
        signal: controller.signal,
        fail(error) {
            if (!current() || failed) return;
            failed = true;
            vm.GetDiyTableRowModelFinish = false;
            vm.FormLoadError = typeof error === 'string' ? error : error?.Msg || error?.message || '请求未完成，请重试或关闭后重新打开。';
            if (typeof callback === 'function') callback(false);
        }
    };
}
