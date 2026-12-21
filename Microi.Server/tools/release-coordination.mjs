import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFile, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import * as releaseLocks from './release-lock.mjs';

const upstreamRepositories = {
    api: ['Microi.Server/Microi.net', 'Microi.Server/Microi.AI', 'Microi.Server/Microi.MCP',
        'Microi.Server/Microi.WorkFlow', 'Microi.Server/Microi.Vision'],
    pc: ['Microi.Client/src/views/webos'],
};
const gitOptions = { encoding: 'utf8', timeout: 5000, windowsHide: true };
let immutableGitChecks;
let releaseGitSnapshot;
// 同轮发布的多个历史回执通常来自同一条提交链。只接受 git 实际返回的父子边，
// 图不完整、浅克隆或检索失败时仍由逐项 merge-base 判断，不能从日期或列表顺序推断。
function provenAncestor(directory, ancestor, descendant) {
    const key = `parents:${directory}`;
    if (!immutableGitChecks.has(key)) {
        const graph = new Map();
        const result = spawnSync('git', ['-C', directory, 'rev-list', '--parents', '--max-count=8192', '--all', descendant],
            { ...gitOptions, maxBuffer: 4 * 1024 * 1024 });
        if (result.status === 0) {
            for (const line of result.stdout.trim().split(/\r?\n/)) {
                const [id, ...parents] = line.split(' ');
                graph.set(id, parents);
            }
        }
        immutableGitChecks.set(key, graph);
    }
    const graph = immutableGitChecks.get(key);
    if (!graph.has(ancestor) || !graph.has(descendant)) return false;
    const visited = new Set();
    const pending = [descendant];
    while (pending.length) {
        const id = pending.pop();
        if (id === ancestor) return true;
        if (visited.has(id)) continue;
        visited.add(id);
        for (const parent of graph.get(id) || []) pending.push(parent);
    }
    return false;
}

function runGit(directory, ...args) {
    // 同一轮只读核验中，同一原分支与工作树清单可能被几十份历史交付回执反复读取。
    // 先固定这些读数，返回成功前逐项重新执行并比较。不同包、标签和续发之间绝不复用。
    const snapshot = releaseGitSnapshot;
    const mutable = snapshot && (args[0] === 'rev-parse' || args[0] === 'worktree' && args[1] === 'list');
    const mutableKey = mutable && JSON.stringify([directory, ...args]);
    if (mutable && snapshot.has(mutableKey)) return snapshot.get(mutableKey).result;
    if (snapshot && args[0] === 'merge-base' && args[1] === '--is-ancestor'
        && (args[3] === 'HEAD' || args[3]?.startsWith('refs/heads/'))) {
        const tip = runGit(directory, 'rev-parse', '--verify', args[3]);
        if (tip.status !== 0) return tip;
        args[3] = tip.stdout.trim();
    }
    const immutable = args[0] === 'merge-base' && args[1] === '--is-ancestor' && [args[2],args[3]].every(a=>/^[a-f0-9]{40}$/.test(a))
        || args[0] === 'ls-tree' && args.some(a=>/^[a-f0-9]{40}$/.test(a))
        || args[0] === 'cat-file' && args[1] === '-t' && /^[a-f0-9]{40}$/.test(args[2])
        || args[0] === 'check-ref-format';
    const key = immutableGitChecks && immutable ? JSON.stringify([directory,...args]) : undefined;
    if (key && immutableGitChecks.has(key)) return immutableGitChecks.get(key);
    if (key && args[0] === 'merge-base' && provenAncestor(directory, args[2], args[3])) {
        return { status: 0, stdout: '' };
    }
    const result = spawnSync('git', ['-C', directory, ...args], gitOptions);
    if (key && result.status === 0) immutableGitChecks.set(key,result);
    if (mutable && result.status === 0) snapshot.set(mutableKey, { directory, args, result });
    return result;
}
const execGit = promisify(execFile);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const samePath = (left, right) => {
    const normalize = value => process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value);
    return normalize(left) === normalize(right);
};
function releaseWorktrees(workspace) {
    if (!releaseGitSnapshot && releaseLocks.releaseWorktrees) return releaseLocks.releaseWorktrees(workspace);
    // 原工作区可能尚未合入新版锁；收尾检查仍从 Git 的真实登记读取主工作树。
    const current = fs.realpathSync(workspace);
    if (releaseGitSnapshot) {
        const top = runGit(current, 'rev-parse', '--show-toplevel');
        if (top.status !== 0 || !samePath(top.stdout.trim(), current)) return [current];
    }
    const result = runGit(current, 'worktree', 'list', '--porcelain', '-z');
    if (result.status !== 0) throw new Error('无法核对任务所属的共享 Git 工作树。');
    const roots = result.stdout.split('\0').filter(value => value.startsWith('worktree ')).map(value => path.resolve(value.slice(9)));
    if (!roots.length) throw new Error('未找到任务所属的主工作树。');
    return roots;
}

function readJson(file) {
    if (!fs.lstatSync(file).isFile()) throw new Error(`发布记录必须为普通文件：${file}`);
    const bytes = fs.readFileSync(file);
    return { content: JSON.parse(bytes.toString()), sha256: createHash('sha256').update(bytes).digest('hex') };
}

function verifySource(workspace, repo, commit) {
    // 独立仓库路径可能包含中文。逐段允许汉字，继续拒绝绝对路径、穿越、空段与缩写提交号。
    const relativeName = repo === '.' || repo.split('/').every(part => /^[a-zA-Z0-9_.\p{Script=Han}-]+$/u.test(part));
    if (!relativeName || (repo !== '.' && repo.split('/').some(part => part === '.' || part === '..')) || !/^[0-9a-f]{40}$/.test(commit)) {
        throw new Error('发布合入证明的仓库路径或提交号无效。');
    }
    const result = runGit(path.resolve(workspace, repo), 'merge-base', '--is-ancestor', commit, 'HEAD');
    if (result.status !== 0) throw new Error(`发布候选未合入 ${repo} 的 ${commit}。`);
}

function relativeSource(value) {
    return typeof value === 'string' && value.length > 0 && !path.isAbsolute(value)
        && !value.includes('\\') && !value.split('/').some(part => !part || part === '.' || part === '..');
}

function requireRepository(primary, repository) {
    if (repository !== '.' && !relativeSource(repository)) throw new Error('任务源码仓库路径无效。');
    const root = path.resolve(primary, repository);
    const result = runGit(root, 'rev-parse', '--show-toplevel');
    if (result.status !== 0 || !samePath(result.stdout.trim(), root)) throw new Error(`任务源码不是独立仓库：${repository}。`);
    return root;
}

function requireRegularPath(root, relative) {
    if (!relativeSource(relative)) throw new Error('任务源码文件路径无效。');
    const resolvedRoot = fs.realpathSync(root);
    const target = path.join(resolvedRoot, relative);
    let current = target;
    while (!samePath(current, resolvedRoot)) {
        const entry = fs.lstatSync(current);
        if (entry.isSymbolicLink()) throw new Error('任务源码路径不允许符号链接或目录联接。');
        current = path.dirname(current);
    }
    if (!fs.lstatSync(target).isFile()) throw new Error('任务源码必须是普通文件。');
    return target;
}

function sourceGitBlob(root, relative, bytes, committedBlob) {
    // 旧提交可能直接保存 CRLF。原始字节已与提交一致时，checkout 过滤不应改变交付身份。
    const rawBlob = createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
    if (rawBlob === committedBlob) return rawBlob;
    // 按仓库自身的文本换行规则比较源码，避免 Windows checkout 的 CRLF 被误判为丢失修复。
    // hash-object 不带 -w，只读计算，不向公开仓写入闭源 Git 对象。
    const result = spawnSync('git', ['-C', root, 'hash-object', `--path=${relative}`, '--stdin'],
        { ...gitOptions, input: bytes });
    const blob = result.stdout?.trim();
    if (result.status !== 0 || !/^[a-f0-9]{40}$/.test(blob || '')) throw new Error('无法计算任务源码的 Git 内容指纹。');
    return blob;
}

function committedRegularBlob(root, commit, relative) {
    const verified = immutableGitChecks?.get(`blob:${root}\0${commit}\0${relative}`);
    if (verified) return verified;
    const result = runGit(root, 'ls-tree', '-z', commit, '--', `:(literal)${relative}`);
    const entry = /^100(?:644|755) blob ([a-f0-9]{40})\t([^\0]+)\0$/.exec(result.stdout || '');
    if (result.status !== 0 || entry?.[2] !== relative) {
        throw new Error(`并行修改证明必须绑定已提交的普通文件：${relative}。`);
    }
    return entry[1];
}

function preservedSource(root, relative, proof, branchHead) {
    if (!proof || typeof proof !== 'object' || Object.keys(proof).length !== 2
        || typeof proof.commit !== 'string' || !/^[a-f0-9]{40}$/.test(proof.commit)
        || typeof proof.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(proof.sha256)) {
        throw new Error(`并行修改证明缺少完整提交号或工作区 SHA-256：${relative}。`);
    }
    const type = runGit(root, 'cat-file', '-t', proof.commit);
    if (type.status !== 0 || type.stdout.trim() !== 'commit'
        || runGit(root, 'merge-base', '--is-ancestor', proof.commit, branchHead).status !== 0) {
        throw new Error(`并行修改证明的提交不属于原分支：${relative}。`);
    }
    const gitBlob = committedRegularBlob(root, proof.commit, relative);
    if (committedRegularBlob(root, branchHead, relative) !== gitBlob) {
        throw new Error(`并行修改证明与原分支当前提交内容不一致：${relative}。`);
    }
    const source = spawnSync('git', ['-C', root, 'cat-file', 'blob', gitBlob], {
        ...gitOptions, encoding: null, maxBuffer: 64 * 1024 * 1024
    });
    if (source.status !== 0) throw new Error(`无法读取并行修改证明中的已验收源码：${relative}。`);
    return { gitBlob, sha256: sha256(source.stdout) };
}

function verifyPreservedWorkingCopy(root, relative, proof) {
    const current = requireRegularPath(root, relative);
    if (sha256(fs.readFileSync(current)) !== proof.sha256) {
        throw new Error(`原工作区中明确保留的并行修改已改变：${relative}。`);
    }
}

function taskRecord(workspace, filename) {
    return primaryTaskRecord(releaseWorktrees(workspace)[0], filename);
}

function primaryTaskRecord(primary, filename) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*\.json$/.test(filename || '')) throw new Error('任务记录文件名无效。');
    const file = requireRegularPath(primary, `.tmp/microi-release-coordination/${filename}`);
    return { primary, file, ...readJson(file) };
}

function withTaskRecordLock(workspace, filename, operation) {
    const before = taskRecord(workspace, filename);
    const directory = `${before.file}.lock`;
    const owner = JSON.stringify({ pid: process.pid, token: randomUUID() });
    try { fs.mkdirSync(directory); }
    catch (error) {
        if (error.code === 'EEXIST') throw new Error('任务协调记录正被其它操作占用；未知或遗留锁不得自动抢占。');
        throw error;
    }
    const ownerFile = path.join(directory, 'owner.json');
    let ownerCreated = false;
    let failure;
    let result;
    try {
        fs.writeFileSync(ownerFile, owner, { flag: 'wx', mode: 0o600 });
        ownerCreated = true;
        const record = taskRecord(workspace, filename);
        if (record.sha256 !== before.sha256) throw new Error('取得任务锁时记录已经变化。');
        const assertOwned = () => {
            if (!fs.lstatSync(directory).isDirectory() || !fs.lstatSync(ownerFile).isFile()
                || fs.readFileSync(ownerFile, 'utf8') !== owner) throw new Error('任务协调锁归属发生变化。');
        };
        result = operation(record, assertOwned);
    } catch (error) { failure = error; }
    try {
        if (ownerCreated) {
            if (!fs.lstatSync(ownerFile).isFile() || fs.readFileSync(ownerFile, 'utf8') !== owner
                || fs.readdirSync(directory).some(name => name !== 'owner.json')) {
                throw new Error('任务协调锁已变化，保留现场并拒绝自动清除。');
            }
            fs.unlinkSync(ownerFile);
        }
        fs.rmdirSync(directory);
    } catch (error) {
        if (failure) failure = new AggregateError([failure, error], `${failure.message}\n${error.message}`);
        else failure = error;
    }
    if (failure) throw failure;
    return result;
}

function writeTaskRecord(record, content, assertOwned) {
    // 只更新刚刚读取且未发生并行修改的任务记录，不能覆盖另一会话的新进度。
    if (readJson(record.file).sha256 !== record.sha256) throw new Error('任务记录已被其它会话更新。');
    assertOwned();
    const pending = `${record.file}.${process.pid}.${randomUUID()}.next`;
    let created = false;
    try {
        fs.writeFileSync(pending, `${JSON.stringify(content, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
        created = true;
        if (readJson(record.file).sha256 !== record.sha256) throw new Error('任务记录已被其它会话更新。');
        assertOwned();
        fs.renameSync(pending, record.file);
    } finally {
        if (created && fs.existsSync(pending)) fs.unlinkSync(pending);
    }
}

function temporaryTaskPaths(primary, record, additional = []) {
    if (!Array.isArray(additional)) throw new Error('任务临时路径必须是数组。');
    if (record.temporaryPaths !== undefined && !Array.isArray(record.temporaryPaths)) throw new Error('记录中的 temporaryPaths 必须是数组。');
    const values = [...additional, ...(record.temporaryPaths || [])];
    for (const automatic of [record.worktree, record.temporaryRoot]) {
        if (automatic !== undefined && automatic !== null && automatic !== '') values.push(automatic);
    }
    const paths = [];
    for (const value of values) {
        if (typeof value !== 'string' || !value.trim()) throw new Error('任务临时路径必须是非空字符串。');
        const target = path.resolve(primary, value);
        if (samePath(target, primary)) continue;
        const toPrimary = path.relative(target, primary);
        const containsPrimary = !toPrimary || toPrimary !== '..' && !toPrimary.startsWith(`..${path.sep}`) && !path.isAbsolute(toPrimary);
        if (target === path.parse(target).root || containsPrimary
            || samePath(target, path.join(primary, '.tmp')) || samePath(target, path.join(primary, '.git'))) {
            throw new Error('不能将共享工作区或共享临时根登记为任务清理目标。');
        }
        if (!paths.some(item => samePath(item, target))) paths.push(target);
    }
    return paths.sort();
}

const deliveryManifestHash = delivery => sha256(JSON.stringify({
    sourceFiles: delivery.sourceFiles, sourceRepositories: delivery.sourceRepositories, temporaryPaths: delivery.temporaryPaths
}));

function nestedSourceRepositories(root) {
    const result = [];
    const pending = [root];
    const skip = new Set(['.git', '.tmp', 'node_modules', 'bin', 'obj', 'TestResults']);
    while (pending.length) {
        const directory = pending.pop();
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
            if (!entry.isDirectory() || entry.isSymbolicLink() || skip.has(entry.name)) continue;
            const child = path.join(directory, entry.name);
            if (fs.existsSync(path.join(child, '.git'))) result.push(path.relative(root, child).replaceAll('\\', '/'));
            pending.push(child);
        }
    }
    return result;
}

/** 保存任务的最小源码指纹；此步骤不删除目录，也不将“本地测试通过”改成“交付完成”。 */
export function captureTaskDelivery(workspace, filename, { files, temporaryPaths = [] } = {}) {
    return withTaskRecordLock(workspace, filename, (record, assertOwned) => {
    if (!Array.isArray(files) || !files.length || files.length > 1000) throw new Error('任务交付必须逐项声明非空源码文件清单。');
    const originalBranch = record.content.originalBranch || record.content.branch;
    if (!originalBranch || runGit(record.primary, 'check-ref-format', `refs/heads/${originalBranch}`).status !== 0) {
        throw new Error('任务必须记录真实原分支。');
    }
    const primaryBranch = runGit(record.primary, 'symbolic-ref', '--quiet', '--short', 'HEAD').stdout.trim();
    if (primaryBranch !== originalBranch) throw new Error('任务原分支与主工作区当前分支不一致。');
    const sourceRoot = path.resolve(record.primary, record.content.worktree || record.primary);
    const taskTemporaryPaths = temporaryTaskPaths(record.primary, record.content, temporaryPaths);
    const seen = new Set();
    const sourceFiles = files.map(item => {
        const repository = item.repository || '.';
        const key = `${repository}/${item.path}`;
        if (seen.has(key)) throw new Error('任务源码清单不能重复。');
        seen.add(key);
        const targetRepository = requireRepository(record.primary, repository);
        const candidateRepository = requireRepository(sourceRoot, repository);
        const branch = repository === '.' ? originalBranch : runGit(targetRepository, 'symbolic-ref', '--quiet', '--short', 'HEAD').stdout.trim();
        if (!branch) throw new Error(`无法确认 ${repository} 的原分支。`);
        const location = { repository, path: item.path, branch };
        if (Object.hasOwn(item, 'preserveWorkingCopy')) {
            if (!relativeSource(item.path)) throw new Error('任务源码文件路径无效。');
            // 并行编辑按路径独立核验，已验收源码仍由原分支可达提交提供。
            const preserveWorkingCopy = item.preserveWorkingCopy;
            const branchHead = runGit(targetRepository, 'rev-parse', `refs/heads/${branch}`).stdout.trim();
            const source = preservedSource(targetRepository, item.path, preserveWorkingCopy, branchHead);
            verifyPreservedWorkingCopy(targetRepository, item.path, preserveWorkingCopy);
            return { ...location, ...source, preserveWorkingCopy };
        }
        const target = requireRegularPath(candidateRepository, item.path);
        const bytes = fs.readFileSync(target);
        const committedBlob = runGit(candidateRepository, 'rev-parse', `HEAD:${item.path}`).stdout?.trim();
        return { ...location, sha256: sha256(bytes), gitBlob: sourceGitBlob(candidateRepository, item.path, bytes, committedBlob) };
    }).sort((left, right) => `${left.repository}/${left.path}`.localeCompare(`${right.repository}/${right.path}`));
    const sourceRepositories = [];
    const repositories = new Set(['.', ...sourceFiles.map(item => item.repository),
        ...(!samePath(sourceRoot, record.primary) ? nestedSourceRepositories(sourceRoot) : [])]);
    for (const repository of repositories) {
        const target = requireRepository(record.primary, repository);
        const branch = repository === '.' ? originalBranch
            : sourceFiles.find(item => item.repository === repository)?.branch
                || runGit(target, 'symbolic-ref', '--quiet', '--short', 'HEAD').stdout.trim();
        if (!branch) throw new Error(`无法确认 ${repository} 的原分支。`);
        const roots = new Set([requireRepository(sourceRoot, repository)]);
        const preserved = sourceFiles.filter(item => item.repository === repository && item.preserveWorkingCopy);
        // 同一任务登记在 temporaryPaths 中的其它工作树也必须证明源码已合入，不能只核验任意未改文件。
        for (const candidate of releaseWorktrees(target)) {
            if (taskTemporaryPaths.some(temporary => {
                const relative = path.relative(temporary, candidate);
                return !relative || relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
            })) roots.add(candidate);
        }
        for (const candidate of roots) {
            const candidateCommit = runGit(candidate, 'rev-parse', 'HEAD').stdout.trim();
            if (!/^[a-f0-9]{40}$/.test(candidateCommit)) throw new Error('无法核对候选源码提交。');
            if (!samePath(candidate, target)) {
                for (const item of preserved) {
                    const bytes = fs.readFileSync(requireRegularPath(candidate, item.path));
                    if (sourceGitBlob(candidate, item.path, bytes, item.gitBlob) !== item.gitBlob) {
                        throw new Error(`候选工作树源码与原分支已验收内容不一致：${repository}/${item.path}。`);
                    }
                }
                const dirty = runGit(candidate, 'diff', '--name-only', '-z', 'HEAD');
                const untracked = runGit(candidate, 'ls-files', '--others', '--exclude-standard', '-z');
                if (dirty.status !== 0 || untracked.status !== 0) throw new Error('无法核对候选未提交源码。');
                for (const relative of `${dirty.stdout}${untracked.stdout}`.split('\0').filter(Boolean)) {
                    if (!sourceFiles.some(item => item.repository === repository && item.path === relative)) {
                        throw new Error(`候选尚有未登记改动：${repository}/${relative}。`);
                    }
                }
            }
            sourceRepositories.push({ repository, branch, candidateCommit, worktree: path.resolve(candidate) });
        }
    }
    const delivery = {
        schema: 'microi.task.delivery.v1',
        capturedAt: new Date().toISOString(),
        sourceFiles,
        sourceRepositories,
        temporaryPaths: taskTemporaryPaths
    };
    delivery.sourceManifestSha256 = deliveryManifestHash(delivery);
    writeTaskRecord(record, { ...record.content, delivery, updatedAt: delivery.capturedAt }, assertOwned);
    return delivery;
    });
}

/** 独立回读原分支源码和工作树登记。目录消失或测试通过都不能单独证明任务已收尾。 */
export function verifyTaskClosure(workspace, filename, { completedSnapshot = false } = {}) {
    return verifyRecordedClosure(taskRecord(workspace, filename), filename, completedSnapshot);
}

function verifyRecordedClosure(record, filename, completedSnapshot) {
    const delivery = record.content.delivery;
    if (delivery?.schema !== 'microi.task.delivery.v1' || !Array.isArray(delivery.sourceFiles)
        || !delivery.sourceFiles.length || !Array.isArray(delivery.temporaryPaths)
        || !Array.isArray(delivery.sourceRepositories) || !delivery.sourceRepositories.length
        || delivery.sourceManifestSha256 !== deliveryManifestHash(delivery)) {
        throw new Error(`任务缺少完整源码交付指纹：${filename}。先执行 --task-capture。`);
    }
    const sourceHeads = {};
    const branches = new Map();
    for (const candidate of delivery.sourceRepositories) {
        const root = requireRepository(record.primary, candidate.repository);
        const head = runGit(root, 'rev-parse', `refs/heads/${candidate.branch}`).stdout.trim();
        const deliveredHead = completedSnapshot ? record.content.completion?.sourceHeads?.[candidate.repository] : head;
        if (!/^[a-f0-9]{40}$/.test(candidate.candidateCommit || '') || !candidate.branch
            || runGit(root, 'check-ref-format', `refs/heads/${candidate.branch}`).status !== 0
            || !/^[a-f0-9]{40}$/.test(deliveredHead || '')
            || runGit(root, 'merge-base', '--is-ancestor', candidate.candidateCommit, deliveredHead).status !== 0
            || completedSnapshot && runGit(root, 'merge-base', '--is-ancestor', deliveredHead, `refs/heads/${candidate.branch}`).status !== 0) {
            throw new Error(`候选提交尚未完整合入原分支：${candidate.repository} ${candidate.candidateCommit}。`);
        }
        sourceHeads[candidate.repository] = deliveredHead;
        branches.set(`${candidate.repository}\0${candidate.branch}`, { root, head, deliveredHead, branch: candidate.branch, paths: [], blobs: new Map() });
    }
    for (const item of delivery.sourceFiles) {
        const group = branches.get(`${item.repository}\0${item.branch}`);
        if (!relativeSource(item.path) || !/^[a-f0-9]{64}$/.test(item.sha256 || '')
            || !/^[a-f0-9]{40}$/.test(item.gitBlob || '')
            || !group || !/^[a-f0-9]{40}$/.test(group.head)) {
            throw new Error('任务源码交付指纹包含无效路径、分支或哈希。');
        }
        group.paths.push(item.path);
    }
    // 一次核验只固定一次原分支；按提交分批读取不可变树，逐文件比较 Blob。literal 与 NUL 保留中文和特殊路径。
    for (const group of branches.values()) {
        for (let start = 0; start < group.paths.length; start += 32) {
            const paths = group.paths.slice(start, start + 32).map(file => `:(literal)${file}`);
            const result = runGit(group.root, 'ls-tree', '-r', '-z', group.deliveredHead, '--', ...paths);
            if (result.status !== 0) throw new Error(`无法读取已验收提交树：${group.deliveredHead}`);
            for (const row of result.stdout.split('\0')) {
                const entry = /^100(?:644|755) blob ([a-f0-9]{40})\t([\s\S]+)$/.exec(row);
                if (entry) {
                    group.blobs.set(entry[2], entry[1]);
                    // 历史工作区保留证明与交付清单可能引用同一不可变树。仅复用上面已验证的普通文件。
                    immutableGitChecks?.set(`blob:${group.root}\0${group.deliveredHead}\0${entry[2]}`, entry[1]);
                }
            }
        }
    }
    for (const item of delivery.sourceFiles) {
        const { root, deliveredHead, blobs } = branches.get(`${item.repository}\0${item.branch}`);
        if (blobs.get(item.path) !== item.gitBlob) {
            throw new Error(`任务源码尚未完整合入原分支 ${item.repository}:${item.branch}：${item.path}。`);
        }
        if (Object.hasOwn(item, 'preserveWorkingCopy')) {
            const source = preservedSource(root, item.path, item.preserveWorkingCopy, deliveredHead);
            if (source.gitBlob !== item.gitBlob || source.sha256 !== item.sha256) {
                throw new Error(`并行修改证明中的已验收源码不一致：${item.path}。`);
            }
            // 结案后用结案时的提交验证历史，后续共享编辑允许继续变化。
            if (!completedSnapshot) verifyPreservedWorkingCopy(root, item.path, item.preserveWorkingCopy);
        } else if (!completedSnapshot) {
            const current = requireRegularPath(root, item.path);
            if (sourceGitBlob(root, item.path, fs.readFileSync(current), item.gitBlob) !== item.gitBlob) {
                throw new Error(`原工作区与已验收源码不一致：${item.path}。`);
            }
        }
        sourceHeads[item.repository] = deliveredHead;
    }
    for (const { root, branch, head } of branches.values()) {
        if (runGit(root, 'rev-parse', `refs/heads/${branch}`).stdout.trim() !== head)
            throw new Error(`核验期间原分支已变化：${branch}`);
    }
    const temporaryPaths = temporaryTaskPaths(record.primary, record.content, delivery.temporaryPaths);
    if (temporaryPaths.length !== delivery.temporaryPaths.length
        || temporaryPaths.some((item, index) => !samePath(item, delivery.temporaryPaths[index]))) {
        throw new Error('任务临时路径登记发生变化，必须重新采集交付指纹。');
    }
    for (const root of [record.primary, ...Object.keys(sourceHeads).filter(repo => repo !== '.').map(repo => path.join(record.primary, repo))]) {
        const result = runGit(root, 'worktree', 'list', '--porcelain', '-z');
        if (result.status !== 0) throw new Error('无法回读临时工作树登记。');
        const listed = result.stdout.split('\0').filter(value => value.startsWith('worktree ')).map(value => path.resolve(value.slice(9)));
        for (const target of temporaryPaths) {
            const contains = item => {
                const relative = path.relative(target, item);
                return !relative || relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
            };
            if (listed.some(contains)) {
                throw new Error(`任务临时工作树仍有 Git 登记：${target}。`);
            }
        }
    }
    for (const target of temporaryPaths) {
        if (fs.existsSync(target) || (() => { try { fs.lstatSync(target); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; } })()) {
            throw new Error(`任务临时目录仍存在：${target}。按归属安全清理后再收尾。`);
        }
    }
    if (readJson(record.file).sha256 !== record.sha256) throw new Error('核验期间任务记录已被其它会话更新。');
    return { sourceManifestSha256: delivery.sourceManifestSha256, sourceHeads, temporaryPaths, recordSha256: record.sha256 };
}

/** 收尾入口只写回任务状态；永远不自动删除工作树或改写用户源码。 */
export function closeCoordinationTask(workspace, filename) {
    return withTaskRecordLock(workspace, filename, (initial, assertOwned) => {
    const checked = verifyTaskClosure(workspace, filename);
    const record = taskRecord(workspace, filename);
    if (record.sha256 !== initial.sha256 || record.sha256 !== checked.recordSha256) throw new Error('收尾期间任务记录发生变化。');
    const completion = { schema: 'microi.task.completion.v1', closedAt: new Date().toISOString(), ...checked };
    writeTaskRecord(record, { ...record.content, previousState: record.content.state, state: 'closed', completion, updatedAt: completion.closedAt }, assertOwned);
    return completion;
    });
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

function nextBatchReview(workspace, sessionFile) {
    if (!sessionFile) return null;
    const resolved = path.resolve(sessionFile);
    const reviewFile = `${resolved}.next-batch.json`;
    if (!fs.existsSync(reviewFile)) return null;
    const { content: session } = readJson(resolved);
    const { content: review } = readJson(reviewFile);
    const original = [session.candidate, ...(session.unpublishedRepairs || []).map(entry => entry.candidate)]
        .find(entry => entry?.sha256 === review.originalCandidateSha256);
    if (session.schema !== 'microi.release.session.v1' || session.root !== fs.realpathSync(workspace)
        || path.dirname(resolved) !== path.resolve(session.gateDir) || fs.realpathSync(resolved) !== resolved
        || review.schema !== 'microi.release.next-batch-review.v1' || review.session !== path.basename(resolved)
        || review.version !== session.version || review.started !== session.started || review.planHash !== session.planHash
        || !original || path.dirname(original.file) !== path.dirname(resolved)
        || !Array.isArray(review.tasks) || !review.tasks.length || review.tasks.length > 32) {
        throw new Error('下一批任务审核回执不属于当前发布会话。');
    }
    const snapshot = readJson(original.file);
    const frozenAt = Date.parse(snapshot.content.capturedAt);
    if (snapshot.sha256 !== original.sha256 || !Number.isFinite(frozenAt)) {
        throw new Error('无法校验下一批任务所对应的原冻结候选。');
    }
    const tasks = new Map();
    for (const task of review.tasks) {
        if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*\.json$/.test(task.record)
            || !/^[a-f0-9]{64}$/.test(task.recordSha256) || !task.evidence?.trim()
            || !(Date.parse(task.startedAt) > frozenAt) || !(Date.parse(task.startedAt) <= Date.now())
            || tasks.has(task.record)) throw new Error('下一批任务必须有独立的冻结后启动证据。');
        tasks.set(task.record, task);
    }
    return tasks;
}

export function verifyReleaseCoordination(workspace, channels, sessionFile) {
    // 并行任务可能在核验期间增删或锁定自己的工作树。只读清单变动时允许从头复核一次，
    // 重读任务记录、合入证明及所有分支。分支移动、Git 出错和第二次漂移仍立即拦截。
    for (let attempt = 1; attempt <= 2; attempt++) {
        immutableGitChecks = new Map();
        const snapshot = releaseGitSnapshot = new Map();
        let records;
        try { records = checkReleaseRecords(workspace, channels, sessionFile); }
        finally { immutableGitChecks = undefined; releaseGitSnapshot = undefined; }
        let retry = false;
        for (const { directory, args, result } of snapshot.values()) {
            const current = runGit(directory, ...args);
            if (current.status === 0 && current.stdout === result.stdout) continue;
            if (current.status === 0 && args[0] === 'worktree' && attempt === 1) {
                retry = true;
                continue;
            }
            throw new Error(`交付核验期间分支或工作树发生变化，请重新核对：${directory}`);
        }
        if (!retry) return records;
    }
}

function checkReleaseRecords(workspace, channels, sessionFile) {
    // 每轮固定同一主工作区，避免按历史任务逐次启动 Git 查找它。各仓登记仍在本轮结束前回读。
    const primary = releaseWorktrees(workspace)[0];
    const shared = path.join(primary, '.tmp', 'microi-release-coordination');
    if (!fs.existsSync(shared)) return [];
    const proofFile = path.join(shared, 'proofs', 'included.json');
    const proofs = fs.existsSync(proofFile) ? readJson(proofFile).content : {};
    const deferred = nextBatchReview(workspace, sessionFile);
    const verified = [];
    for (const filename of fs.readdirSync(shared).filter(name => name.endsWith('.json')).sort()) {
        const record = readJson(path.join(shared, filename));
        if (record.content.channels?.length && !record.content.channels.some(channel => channels.includes(channel))) continue;
        if (typeof record.content.state !== 'string' && Object.hasOwn(record.content, 'status')) {
            throw new Error(`任务记录未提供标准 state 字段：${filename}（status=${String(record.content.status)}）。请由所属任务核对范围与实际验收状态。`);
        }
        if (['closed', 'completed', 'complete'].includes(record.content.state)
            || record.content.delivery && record.content.state === 'published') {
            if (record.content.completion?.schema !== 'microi.task.completion.v1'
                || record.content.completion.sourceManifestSha256 !== record.content.delivery?.sourceManifestSha256) {
                throw new Error(`任务收尾缺少执行回执：${filename}。`);
            }
            const closure = verifyRecordedClosure(primaryTaskRecord(primary, filename), filename, true);
            if (closure.recordSha256 !== record.sha256) throw new Error(`发布核验期间任务记录发生变化：${filename}。`);
            // 历史回执在原工作区核验，发布工作树还必须逐仓包含当时已验收的原分支提交。
            for (const [repo, deliveredHead] of Object.entries(closure.sourceHeads)) {
                requireRepository(workspace, repo);
                verifySource(workspace, repo, deliveredHead);
            }
            continue;
        }
        if (['cancelled', 'published'].includes(record.content.state)) continue;
        // 只将用户已明确留给下一批、在原候选封存后启动且尚未获发布授权的指定任务移出本批。
        // 任何记录更新、已验收提交或合入证明都使旧回执失效，随后按现有门禁重新审查。
        const reviewed = deferred?.get(filename);
        if (reviewed && record.sha256 === reviewed.recordSha256 && record.content.releaseAuthorized === false
            && record.content.state === 'source-verified-local' && !record.content.commit && !proofs[filename]) continue;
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
        const taskClose = options.find(option => option.startsWith('--task-close='));
        const taskCapture = options.find(option => option.startsWith('--task-capture='));
        const taskVerify = options.find(option => option.startsWith('--task-verify='));
        if ([taskClose, taskCapture, taskVerify].filter(Boolean).length > 1) throw new Error('任务交付操作只能选择一项。');
        if (taskCapture) {
            console.log(JSON.stringify(captureTaskDelivery(workspace, taskCapture.slice('--task-capture='.length), JSON.parse(fs.readFileSync(0, 'utf8')))));
        } else if (taskClose) {
            console.log(JSON.stringify(closeCoordinationTask(workspace, taskClose.slice('--task-close='.length))));
        } else if (taskVerify) {
            console.log(JSON.stringify(verifyTaskClosure(workspace, taskVerify.slice('--task-verify='.length))));
        } else {
        const session = options.find(option => option.startsWith('--session='));
        const tipsOnly = options.includes('--upstream-tips');
        const channels = options.filter(option => option !== '--upstreams' && option !== '--upstream-tips' && !option.startsWith('--session='));
        if (!tipsOnly || options.includes('--upstreams')) verifyReleaseCoordination(workspace, channels, session?.slice('--session='.length));
        if (tipsOnly || options.includes('--upstreams')) await verifyReleaseUpstreams(workspace, channels);
        }
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}
