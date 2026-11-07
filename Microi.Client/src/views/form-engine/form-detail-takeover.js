function openIdentity(owner) {
    return JSON.stringify([owner.DiyCommon?.GetApiBase?.(), owner.DiyCommon?.GetOsClient?.(),
        owner.DiyCommon?.GetCurrentUser?.()?.Id, owner.TableId, owner.TableName, owner.SysMenuId,
        owner.TableRowId, owner.FormMode, owner.TableChildAuth, owner._sysMenuCloseGeneration,
        owner._formFullInitRequestToken, owner._fieldFormOpenToken, owner._openFormDialogToken]);
}

// 包装只归当前事件对象所有，不改共享V8入口或父表单方法。
export function createDetailPageGuard(owner) {
    const identity = openIdentity(owner);
    const generation = (owner._detailPageGeneration || 0) + 1;
    owner._detailPageGeneration = generation;
    const isCurrent = () => !owner.$?.isUnmounted && !owner._isDestroyed && !owner._isBeingDestroyed
        && generation === owner._detailPageGeneration && identity === openIdentity(owner);
    return { isCurrent, bind(v8) {
        const open = v8.OpenAppDialog;
        if (typeof open === 'function') {
            v8.OpenAppDialog = function (...args) {
                if (!isCurrent()) return;
                return open.apply(this, args);
            };
        }
    } };
}
