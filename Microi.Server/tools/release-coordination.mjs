import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { releaseWorktrees } from './release-lock.mjs';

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
    const result = spawnSync('git', ['-C', path.resolve(workspace, repo), 'merge-base', '--is-ancestor', commit, 'HEAD'], { timeout: 5000, windowsHide: true });
    if (result.status !== 0) throw new Error(`发布候选未合入 ${repo} 的 ${commit}。`);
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
        const proof = proofs[filename];
        if (!proof || proof.recordSha256 !== record.sha256 || !proof.commits?.['.']) {
            throw new Error(`同批任务尚无当前记录的合入证明：${filename}。请完成验收和源码合并后再发布。`);
        }
        for (const [repo, commit] of Object.entries(proof.commits)) verifySource(workspace, repo, commit);
        verified.push(filename);
    }
    return verified;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try {
        const [workspace, ...channels] = process.argv.slice(2);
        verifyReleaseCoordination(workspace, channels);
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}
