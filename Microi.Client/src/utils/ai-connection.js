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
    // WorkBuddy 原生连接目录独立于项目文件；先注册选定连接，再分别报告配置、信任和当前对话状态。
    return '连接当前工作区的 MCP：\n1. npm install -g @microi.net/cli@latest --registry=https://registry.npmjs.org/\n2. 将以下 JSON 通过标准输入交给 microi auth import --session-stdin --workspace "<工作区绝对路径>" --json：\n'
        + JSON.stringify(connection)
        + '\n3. 执行 microi profile list --workspace "<工作区绝对路径>" --json，以本次导入的 ApiBase + OsClient + OsClientType + OsClientNetwork 完整匹配 mcpName，后续固定使用该连接。先执行 microi ai init --workspace "<工作区绝对路径>" --json 同步 Skills，再完整读取 microi.skills/microi-codex-installer/SKILL.md；此通用初始化不代表 WorkBuddy 原生注册完成。'
        + '\n4. 若当前宿主是 WorkBuddy，执行 microi ai init --host workbuddy --profile <mcpName> --workspace "<工作区绝对路径>" --json，再执行 microi doctor --host workbuddy --profile <mcpName> --workspace "<工作区绝对路径>" --json；其它宿主执行通用 ai init、doctor。WorkBuddy 必须检查其实际用户级配置位置、编码、原生条目、禁用与信任状态，项目文件生成或通用 doctor.ok=true 不能证明原生接入完成。不要为不存在的连接要求用户点信任，不改写宿主审批记录。'
        + '\n5. 优先调用宿主已有 microi_codex 统一入口（先 profiles，再按 profile 调用 microi_get_status），或该连接的原始 microi_* 工具；不能只搜索 microi_* 前缀就认定不可用。'
        + '\n6. 仅当当前对话未注入可用工具入口，且宿主允许执行终端时，在当前对话继续使用官方命令：\nmicroi mcp tools --profile <mcpName> --workspace "<工作区绝对路径>" --json\nmicroi mcp call microi_get_status --params-stdin --profile <mcpName> --workspace "<工作区绝对路径>" --json\n将 {} 作为调用参数通过标准输入传入；后续按 tools 返回的实际工具 Schema 调用同一命令。此入口复用原 MCP 的登录、权限、确认与回读，不手写 stdio 桥接，不改走 HTTP/SQL，不硬编码工具数量。'
        + '\n分别报告原生配置注册、宿主信任/启用、原生工具调用与 CLI 调用结果。仅 CLI 验证成功时只能说明 CLI 通道可用、原生接入尚未确认；mcp-tool-list.json 是工具缓存，不能单独证明当前对话已注册。'
        + '\n权限拒绝、登录失败或宿主明确禁止执行时，按原始错误处理，不通过换入口绕过。配置写入和 CLI 调用成功均不代表宿主已热加载；不要把立即新开会话作为继续工作的前置条件，也不要把 WorkBuddy 误称为千问工作助理。'
        + '\n保留已有连接与模型配置；Token 仅存 CLI 加密存储，不写入命令参数、源码或日志，无需账号密码。';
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
