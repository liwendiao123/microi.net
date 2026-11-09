/**
 * 字段变化的即时校验会以 invalidFields 拒绝 Promise，这是必填提示的正常路径。
 * 只消费当前字段的标准错误映射；Error、未知形状及同步异常交给宿主错误处理器。
 * 不改校验规则、红色提示、表单提交校验或服务端事件。
 */
export function isExpectedFieldValidationFailure(reason, fieldName) {
    if (!reason || typeof reason !== 'object' || Array.isArray(reason) || reason instanceof Error) return false;
    const prototype = Object.getPrototypeOf(reason);
    if (prototype !== Object.prototype && prototype !== null) return false;
    const keys = Object.keys(reason);
    if (keys.length !== 1 || keys[0] !== fieldName) return false;
    const failures = reason[fieldName];
    return Array.isArray(failures) && failures.length > 0 && failures.every(failure =>
        failure && typeof failure === 'object' && failure.field === fieldName
        && typeof failure.message === 'string' && failure.message.length > 0);
}

export function validateChangedField(formRef, fieldName, reportUnexpected) {
    const refs = Array.isArray(formRef) ? formRef : [formRef];
    const report = typeof reportUnexpected === 'function' ? reportUnexpected : error => console.error('[Microi] 字段校验异常', error);
    const onFailure = reason => {
        if (!isExpectedFieldValidationFailure(reason, fieldName)) report(reason);
        return false;
    };
    return Promise.all(refs.map(ref => {
        if (!ref || typeof ref.validateField !== 'function') return Promise.resolve(false);
        try {
            // 同步取得 Promise 并立即登记拒绝处理，保留字段更新与即时校验顺序。
            return Promise.resolve(ref.validateField(fieldName)).catch(onFailure);
        } catch (error) {
            return Promise.resolve(onFailure(error));
        }
    }));
}
