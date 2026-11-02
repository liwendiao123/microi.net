// 与官网 ai-apiengine.md 的推荐提示词保持一致；详细规则仍以工作区 Skills 为准。
// 这是开发需求模板，不含会话凭据，复制时不创建新的开发工具 Token。
export const AI_DEVELOPMENT_PROMPT = [
    "请使用 MCP【连接名】，完整开发【需求描述】，需求文档【路径，可选】。",
    "开工前完整读取 `microi.skills/workspace-conventions/SKILL.md`、`microi.skills/microi-system-delivery/SKILL.md`、`microi.skills/microi-system-delivery/references/progressive-01-标准工作流.md`，按任务读取专项 Skills，落实完整交付清单 1–10（含业务统计、老板经营、领导管理报表）。缺文件先初始化，不得凭摘要声称已读。",
    "先建完整菜单骨架；页面可运行后立即在原菜单展示预览，保留菜单身份、地址和权限，边开发边验收，不得只开放候选地址而让原菜单仍显示“AI开发中”。预览可见不等于验收通过。",
    "持续完成真实业务、全部角色、页面报错和截图验收；开工报告已读文件与计划，收尾逐项给出实现位置、验收证据和未完成项。",
    "允许在指定开发租户创建/更新需求内资源和验收数据。"
].join('\n');

export function buildAiConnectionPrompt(connection) {
    return '连接当前工作区的 MCP：\n1. npm install -g @microi.net/cli@latest\n2. 将以下 JSON 通过标准输入交给 microi auth import --session-stdin：\n'
        + JSON.stringify(connection)
        + '\n3. 执行 microi ai init、microi doctor，再调用 MCP microi_get_status 验证。\n保留已有连接与模型配置；Token 仅存 CLI 加密存储，不写入命令参数、源码或日志，无需账号密码。';
}

export async function copyConnectionText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    const input = document.createElement('textarea');
    input.value = text;
    input.setAttribute('readonly', '');
    input.style.cssText = 'position:fixed;left:-9999px;top:0';
    document.body.appendChild(input);
    try { input.select(); if (!document.execCommand('copy')) throw new Error('当前浏览器不允许复制。'); }
    finally { input.value = ''; input.remove(); }
}
