// 与官网 ai-apiengine.md 的推荐提示词保持一致；详细规则仍以工作区 Skills 为准。
// 这是开发需求模板，不含会话凭据，复制时不创建新的开发工具 Token。
const isCsWork = globalThis.PowerBy === 'cswork';
const cliPackage = isCsWork ? '@cswork/cli' : '@microi.net/cli';
const cliCommand = isCsWork ? 'cswork' : 'microi';
const csWorkProgress = '每次新建或接续任务，使用 `cswork version --json` 和 `npm view @cswork/cli version --json --prefer-online --registry=https://registry.npmjs.org/` 检查 CSWork CLI 版本，通过 `cswork update --background --workspace "<工作区绝对路径>" --json` 后台更新。项目规范中的进度播报统一使用【CSWork当前工作进度】。';

export const AI_DEVELOPMENT_PROMPT = [
    "请使用 MCP【连接名】，完整开发【需求描述】，需求文档【路径，可选】。",
    "遵循 `microi.skills/microi-system-delivery/SKILL.md` 及其必读规范；允许在指定开发租户创建/更新需求内资源和验收数据。",
    isCsWork ? csWorkProgress : ''
].filter(Boolean).join('\n');

export function buildAiConnectionPrompt(connection) {
    // 首次安装前 Skills 可能尚不存在，因此保留安全引导命令，宿主差异交由安装 Skill 维护。
    return `连接当前工作区的 MCP：\n1. npm install -g ${cliPackage}@latest --registry=https://registry.npmjs.org/\n2. 将以下 JSON 通过标准输入交给 ${cliCommand} auth import --session-stdin --workspace "<工作区绝对路径>" --json（凭据不写入命令或日志）：\n`
        + JSON.stringify(connection)
        + `\n3. 执行 ${cliCommand} ai init --workspace "<工作区绝对路径>" --json；完整读取 microi.skills/microi-codex-installer/SKILL.md，按当前宿主完成连接、诊断与 microi_get_status 验证。`
        + (isCsWork ? `\n4. ${csWorkProgress}` : '');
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
