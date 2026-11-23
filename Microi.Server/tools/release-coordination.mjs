import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { releaseWorktrees } from './release-lock.mjs';

const upstreamRepositories = {
    api: ['Microi.Server/Microi.net', 'Microi.Server/Microi.AI', 'Microi.Server/Microi.MCP',
        'Microi.Server/Microi.WorkFlow', 'Microi.Server/Microi.Vision'],
    pc: ['Microi.Client/src/views/webos'],
};
const gitOptions = { encoding: 'utf8', timeout: 5000, windowsHide: true };
const runGit = (directory, ...args) => spawnSync('git', ['-C', directory, ...args], gitOptions);
const execGit = promisify(execFile);

function readJson(file) {
    if (!fs.lstatSync(file).isFile()) throw new Error(`发布记录必须为普通文件：${file}`);
    const bytes = fs.readFileSync(file);
    return { content: JSON.parse(bytes.toString()), sha256: createHash('sha256').update(bytes).digest('hex') };
}

function verifySource(workspace, repo, commit) {
    const relativeName = repo === '.' || /^[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*$/.test(repo);
    if (!relativeName || (repo !== '.' && repo.split('/').some(part => part === '.' || part === '..')) || !/^[0-9a-f]{40}$/.test(commit)) {
        throw new Error('发布合入证明的仓库路径或提交号无效。');
    }
    const result = runGit(path.resolve(workspace, repo), 'merge-base', '--is-ancestor', commit, 'HEAD');
    if (result.status !== 0) throw new Error(`发布候选未合入 ${repo} 的 ${commit}。`);
}

export async function verifyReleaseUpstreams(workspace, channels) {
    const primary = releaseWorktrees(workspace)[0];
    const repositories = new Set(['.', ...channels.flatMap(channel => upstreamRepositories[channel] ?? [])]);
    // 只读核对原分支远端。一个较旧的本地 tracking ref 不能证明候选包含远端已交付内容。
    const results = await Promise.allSettled([...repositories].map(async repo => {
        const source = path.resolve(primary, repo);
        const top = runGit(source, 'rev-parse', '--show-toplevel').stdout?.trim();
        if (!top || path.resolve(top) !== source) return;
        const branch = runGit(source, 'symbolic-ref', '--quiet', '--short', 'HEAD').stdout?.trim();
        if (!branch) return;
        const remote = runGit(source, 'config', '--get', `branch.${branch}.remote`).stdout?.trim();
        const ref = runGit(source, 'config', '--get', `branch.${branch}.merge`).stdout?.trim();
        if (!remote && !ref) return;
        if (!remote || !ref?.startsWith('refs/heads/')) throw new Error(`${repo} 原分支上游配置不完整。`);
        let identity;
        try {
            const { stdout } = await execGit('git', ['-C', source, 'ls-remote', '--exit-code', '--refs', '--', remote, ref], {
                ...gitOptions, timeout: 15000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never' },
            });
            identity = stdout.trim().split('\t');
        } catch {
            throw new Error(`无法回读 ${repo} 原分支 ${ref} 的远端提交。`);
        }
        if (identity.length !== 2 || identity[1] !== ref) throw new Error(`${repo} 原分支远端提交回执无效。`);
        verifySource(workspace, repo, identity[0]);
    }));
    const failures = results.filter(result => result.status === 'rejected').map(result => result.reason.message);
    if (failures.length) throw new Error(failures.join('\n'));
}

export function verifyReleaseCoordination(workspace, channels) {
    const shared = path.join(releaseWorktrees(workspace)[0], '.tmp', 'microi-release-coordination');
    if (!fs.existsSync(shared)) return [];
    const proofFile = path.join(shared, 'proofs', 'included.json');
    const proofs = fs.existsSync(proofFile) ? readJson(proofFile).content : {};
    const verified = [];
    for (const filename of fs.readdirSync(shared).filter(name => name.endsWith('.json')).sort()) {
        const record = readJson(path.join(shared, filename));
        if (record.content.channels?.length && !record.content.channels.some(channel => channels.includes(channel))) continue;
        if (['cancelled', 'published'].includes(record.content.state)) continue;
        if (!['ready', 'validated-local', 'audit-verified'].includes(record.content.state)) {
            throw new Error(`同批任务尚未完成验收：${filename}。`);
        }
        const proof = proofs[filename];
        if (!proof || proof.recordSha256 !== record.sha256 || !proof.commits?.['.']) {
            throw new Error(`同批任务尚无当前记录的合入证明：${filename}。请完成验收和源码合并后再发布。`);
        }
        for (const [repo, commit] of Object.entries(proof.commits)) verifySource(workspace, repo, commit);
        if (record.content.commit) verifySource(workspace, '.', record.content.commit);
        verified.push(filename);
    }
    return verified;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try {
        const [workspace, ...options] = process.argv.slice(2);
        const channels = options.filter(option => option !== '--upstreams');
        verifyReleaseCoordination(workspace, channels);
        if (options.includes('--upstreams')) await verifyReleaseUpstreams(workspace, channels);
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}
