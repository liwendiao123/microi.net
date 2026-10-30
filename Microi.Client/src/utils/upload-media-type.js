// 媒体类型只控制选择入口与前端格式提示；真实文件权限、大小及内容校验仍由服务端执行。
export function uploadMediaType(config = {}) {
    const type = String(config?.MediaType || 'file').trim().toLowerCase();
    return ['image', 'video'].includes(type) ? type : 'file';
}

export function uploadMediaAccept(config) {
    const type = uploadMediaType(config);
    return type === 'file' ? '' : `${type}/*`;
}

export function matchesUploadMedia(file, config) {
    const type = uploadMediaType(config);
    if (type === 'file') return true;
    const mime = String(file?.type || '').toLowerCase();
    if (mime && mime !== 'application/octet-stream') return mime.startsWith(`${type}/`);
    // 部分系统选择器不返回 MIME，兼容常见媒体扩展名；不依赖此检查作为安全边界。
    const extension = String(file?.name || '').split('.').pop().toLowerCase();
    const allowed = type === 'image'
        ? ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'heic', 'heif', 'avif', 'tif', 'tiff', 'svg']
        : ['mp4', 'mov', 'm4v', 'webm', 'avi', 'mkv', '3gp', 'mpeg', 'mpg', 'wmv', 'flv'];
    return allowed.includes(extension);
}
