const layoutFields = new Set([
    'Alert', 'AutoNumber', 'Button', 'CollapseGroup', 'DevComponent', 'Divider',
    'Empty', 'Html', 'HTML', 'StaticText', 'TableChild', 'Tabs'
]);

export function isRequiredFormField(form, field, tab) {
    if (form.FormMode === 'View' || ![true, 1, '1', 'true'].includes(field.NotEmpty)
        || layoutFields.has(field.Component)) {
        return false;
    }
    // 页签切换和折叠只是展示状态，权限和 V8 隐藏才决定字段能否要求填写。
    return ![false, 0, '0'].includes(tab?.Display)
        && form.FieldIsVisible(field)
        && (!(form.ShowFieldsEnabled || form.ShowFields.length) || form.ShowFields.includes(field.Name))
        && !form.HideFields.includes(field.Name)
        && form.GetBaseFieldIsShow(field)
        && !form.GetFieldReadOnly(field);
}

export function isEmptyFormFieldValue(field, value) {
    if (value == null) return true;
    if (typeof value === 'string') {
        const text = value.trim();
        if (['', 'null', 'undefined'].includes(text)) return true;
        if (field.Component === 'RichText') {
            // 空编辑器会返回段落和换行占位。图片、附件或其他正文节点仍可单独构成内容。
            return !text.replace(/<\/?(?:p|div|br|span)\b[^>]*>|&nbsp;|&#160;|[\u00a0\u200b]/gi, '').trim();
        }
        if (text[0] === '[' || text[0] === '{') {
            return (field.Component !== 'Text' && field.Component !== 'Textarea' && field.Component !== 'CodeEditor')
                && /^(?:\[\s*\]|\{\s*\})$/.test(text);
        }
        return false;
    }
    if (Array.isArray(value)) return value.length === 0;
    return typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value))
        && Object.keys(value).length === 0;
}
