import { resolveUploadLimit } from './upload-response.js';

// 小程序持久化的是文件元数据，不一定带 PC 上传队列的 State。
export function fileDisplayState(file) {
    const state = file?.State;
    if (state !== undefined && state !== null && state !== '') return state;
    return file?.Path ? 1 : 0;
}

// 服务端可能强制私有；字段和附件任一要求私有时，都不能拼接公有地址。
export function requiresPrivateFileUrl(file, config = {}) {
    return resolveUploadLimit(file, false)
        || resolveUploadLimit(null, config.Limit)
        || config.EnableRolePermission === true;
}

export function attachmentExtension(file = {}, url = '') {
    for (const value of [file.Name, file.name, file.Path, file.FilePathName, url]) {
        const name = String(value || '').split(/[?#]/)[0].split(/[\\/]/).pop();
        const extension = name?.match(/\.([a-z0-9]+)$/i)?.[1];
        if (extension) return extension.toLowerCase();
    }
    return '';
}

export function localAttachmentPreviewKind(file, url, config = {}, sysConfig = {}) {
    const extension = attachmentExtension(file, url);
    if (['mp4', 'webm', 'ogg', 'mov', 'm4v'].includes(extension)) return 'video';
    // 已配置 OnlyOffice 时继续使用原有预览/编辑/版本流程。
    if (extension === 'docx' && config.EnableOfficePreview !== false
        && !sysConfig.Is_online_office && !sysConfig.OnlyOfficeApiBase) return 'docx';
    return '';
}
