import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
    captureTaskDelivery, closeCoordinationTask, verifyReleaseCoordination, verifyTaskClosure
} from '../../tools/release-coordination.mjs';

const workspace = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const tool = path.join(workspace, 'Microi.Server/tools/release-coordination.mjs');
const name = 'owned-task.json';
function git(root, ...args) {
    return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true, timeout: 10000 }).trim();
}
function commit(root, message = 'fixture') {
    git(root, 'add', 'source.js');
    git(root, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', message);
}
function initialize(root) {
    fs.mkdirSync(root, { recursive: true });
    git(root, 'init', '--quiet', '--initial-branch=main');
    git(root, 'config', 'core.autocrlf', 'false');
    fs.writeFileSync(path.join(root, '.gitignore'), '.tmp/\nprivate/\n');
    fs.writeFileSync(path.join(root, 'source.js'), 'base\n');
    git(root, 'add', '.gitignore');
    commit(root);
}
function fixture(t) {
    const root = fs.mkdtempSync(path.join(workspace, '.tmp', 'coordination-closure-test-'));
    initialize(root);
    // 夹具只在本测试独占目录创建最小 Git 仓库，成功和失败都先清除其登记再普通回收。
    t.after(() => {
        if (fs.existsSync(path.join(root, '.git'))) git(root, 'worktree', 'prune');
        if (fs.existsSync(root)) fs.rmSync(root, { recursive: true });
    });
    const record = path.join(root, '.tmp/microi-release-coordination', name);
    fs.mkdirSync(path.dirname(record), { recursive: true });
    const write = update => fs.writeFileSync(record, JSON.stringify({
        taskId: 'owned-task', workspace: root, worktree: root, branch: 'main',
        channels: ['pc'], state: 'validated-local', ...update
    }));
    write();
    return { root, record, write };
}
const files = [{ repository: '.', path: 'source.js' }];
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

test('已收尾的中文独立仓库可核验，路径穿越和无效提交继续拒绝', t => {
    const f = fixture(t);
    const repository = 'private/技术文档/应用源码';
    const nested = path.join(f.root, repository);
    initialize(nested);
    const proofDir = path.join(path.dirname(f.record), 'proofs');
    fs.mkdirSync(proofDir);
    const check = (repo, head) => {
        const commits = { '.': git(f.root, 'rev-parse', 'HEAD'), [repo]: head };
        fs.writeFileSync(path.join(proofDir, 'included.json'), JSON.stringify({
            [name]: { recordSha256: sha256(fs.readFileSync(f.record)), commits }
        }));
        return verifyReleaseCoordination(f.root, ['pc']);
    };
    const head = git(nested, 'rev-parse', 'HEAD');
    assert.throws(() => check('private/../应用源码', head), /路径或提交号无效/);
    assert.throws(() => check(repository, 'HEAD'), /路径或提交号无效/);
    assert.deepEqual(check(repository, head), [name]);
    captureTaskDelivery(f.root, name, { files: [{ repository, path: 'source.js' }] });
    closeCoordinationTask(f.root, name);
    assert.deepEqual(verifyReleaseCoordination(f.root, ['pc']), []);
});

test('completion rejects a unique uncommitted source and succeeds only after original-branch integration', t => {
    const f = fixture(t);
    fs.writeFileSync(path.join(f.root, 'source.js'), 'fixed\n');
    captureTaskDelivery(f.root, name, { files });
    const before = fs.readFileSync(f.record, 'utf8');
    assert.throws(() => closeCoordinationTask(f.root, name), /尚未完整合入原分支/);
    assert.equal(fs.readFileSync(f.record, 'utf8'), before);
    commit(f.root, 'accept fix');
    const result = closeCoordinationTask(f.root, name);
    assert.equal(result.schema, 'microi.task.completion.v1');
    assert.equal(JSON.parse(fs.readFileSync(f.record)).state, 'closed');
    assert.deepEqual(verifyReleaseCoordination(f.root, ['pc']), []);
});

test('completion rejects a stale task directory and never deletes it as a side effect', t => {
    const f = fixture(t);
    const temporary = path.join(f.root, '.tmp/owned-artifacts');
    fs.mkdirSync(temporary);
    captureTaskDelivery(f.root, name, { files, temporaryPaths: [temporary] });
    assert.throws(() => closeCoordinationTask(f.root, name), /临时目录仍存在/);
    assert.ok(fs.statSync(temporary).isDirectory());
    fs.rmdirSync(temporary);
    assert.doesNotThrow(() => closeCoordinationTask(f.root, name));
});

test('temporaryPaths recorded by the task cannot be omitted from the capture arguments', t => {
    const f = fixture(t);
    const temporary = path.join(f.root, '.tmp/recorded-artifacts');
    fs.mkdirSync(temporary);
    f.write({ temporaryPaths: [temporary] });
    const delivery = captureTaskDelivery(f.root, name, { files });
    assert.deepEqual(delivery.temporaryPaths, [temporary]);
    assert.throws(() => closeCoordinationTask(f.root, name), /临时目录仍存在/);
    assert.equal(JSON.parse(fs.readFileSync(f.record)).state, 'validated-local');
});

test('invalid recorded temporary paths fail closed instead of being silently dropped', t => {
    const f = fixture(t);
    for (const temporaryPaths of [null, {}, [''], [null]]) {
        f.write({ temporaryPaths });
        assert.throws(() => captureTaskDelivery(f.root, name, { files }), /temporaryPaths 必须是数组|任务临时路径必须是非空字符串/);
        assert.equal(JSON.parse(fs.readFileSync(f.record)).delivery, undefined);
    }
});

test('an explicitly owned absent temporary path on another volume is not mistaken for a workspace ancestor', t => {
    const f = fixture(t);
    const external = path.join(os.tmpdir(), `${path.basename(f.root)}-external`);
    assert.equal(fs.existsSync(external), false);
    captureTaskDelivery(f.root, name, { files, temporaryPaths: [external] });
    assert.doesNotThrow(() => closeCoordinationTask(f.root, name));
});

test('the source is captured from the candidate and must reach the original branch before candidate removal', t => {
    const f = fixture(t);
    const candidate = path.join(f.root, '.tmp/candidate');
    git(f.root, 'worktree', 'add', '--quiet', '--detach', candidate);
    try {
        f.write({ worktree: candidate });
        fs.writeFileSync(path.join(candidate, 'source.js'), 'candidate fix\n');
        commit(candidate, 'candidate fix');
        captureTaskDelivery(candidate, name, { files });
        assert.throws(() => verifyTaskClosure(candidate, name), /尚未完整合入原分支/);
        git(f.root, 'merge', '--ff-only', git(candidate, 'rev-parse', 'HEAD'));
        assert.throws(() => verifyTaskClosure(f.root, name), /仍有 Git 登记/);
        git(f.root, 'worktree', 'remove', candidate);
        assert.doesNotThrow(() => closeCoordinationTask(f.root, name));
    } finally {
        if (fs.existsSync(candidate)) git(f.root, 'worktree', 'remove', candidate);
    }
});

test('a removed directory with an abandoned Git worktree registration still blocks completion', t => {
    const f = fixture(t);
    const candidate = path.join(f.root, '.tmp/candidate');
    git(f.root, 'worktree', 'add', '--quiet', '--detach', candidate);
    f.write({ worktree: candidate });
    captureTaskDelivery(f.root, name, { files });
    fs.rmSync(candidate, { recursive: true });
    assert.throws(() => closeCoordinationTask(f.root, name), /仍有 Git 登记/);
    git(f.root, 'worktree', 'prune');
    assert.doesNotThrow(() => closeCoordinationTask(f.root, name));
});

test('an unchanged declared file cannot conceal an unmerged committed candidate file', t => {
    const f = fixture(t);
    const candidate = path.join(f.root, '.tmp/candidate');
    git(f.root, 'worktree', 'add', '--quiet', '--detach', candidate);
    try {
        fs.writeFileSync(path.join(candidate, 'omitted.js'), 'unique fix\n');
        git(candidate, 'add', 'omitted.js');
        commit(candidate, 'fix omitted file');
        f.write({ worktree: candidate });
        captureTaskDelivery(f.root, name, { files });
        git(f.root, 'worktree', 'remove', candidate);
        assert.throws(() => closeCoordinationTask(f.root, name), /候选提交尚未完整合入原分支/);
    } finally {
        if (fs.existsSync(candidate)) git(f.root, 'worktree', 'remove', candidate);
    }
});

test('unregistered uncommitted candidate files are rejected before capturing an incomplete manifest', t => {
    const f = fixture(t);
    const candidate = path.join(f.root, '.tmp/candidate');
    git(f.root, 'worktree', 'add', '--quiet', '--detach', candidate);
    const omitted = path.join(candidate, 'omitted.js');
    try {
        fs.writeFileSync(omitted, 'unique uncommitted fix\n');
        f.write({ worktree: candidate });
        assert.throws(() => captureTaskDelivery(f.root, name, { files }), /候选尚有未登记改动.*omitted\.js/);
        assert.equal(JSON.parse(fs.readFileSync(f.record)).delivery, undefined);
        assert.equal(fs.readFileSync(omitted, 'utf8'), 'unique uncommitted fix\n');
    } finally {
        if (fs.existsSync(omitted)) fs.unlinkSync(omitted);
        if (fs.existsSync(candidate)) git(f.root, 'worktree', 'remove', candidate);
    }
});

test('other source worktrees listed only in temporaryPaths still require candidate commit integration', t => {
    const f = fixture(t);
    const candidate = path.join(f.root, '.tmp/candidate');
    git(f.root, 'worktree', 'add', '--quiet', '--detach', candidate);
    try {
        fs.writeFileSync(path.join(candidate, 'omitted.js'), 'unique sibling fix\n');
        git(candidate, 'add', 'omitted.js');
        commit(candidate, 'fix sibling file');
        f.write({ temporaryPaths: [candidate] });
        const delivery = captureTaskDelivery(f.root, name, { files });
        assert.equal(delivery.sourceRepositories.length, 2);
        git(f.root, 'worktree', 'remove', candidate);
        assert.throws(() => closeCoordinationTask(f.root, name), /候选提交尚未完整合入原分支/);
    } finally {
        if (fs.existsSync(candidate)) git(f.root, 'worktree', 'remove', candidate);
    }
});

test('nested repository source is verified independently instead of trusting the public-root commit', t => {
    const f = fixture(t);
    const nested = path.join(f.root, 'private');
    initialize(nested);
    fs.writeFileSync(path.join(nested, 'source.js'), 'private fix\n');
    captureTaskDelivery(f.root, name, { files: [...files, { repository: 'private', path: 'source.js' }] });
    assert.throws(() => closeCoordinationTask(f.root, name), /private:main/);
    commit(nested, 'accept private fix');
    const receipt = closeCoordinationTask(f.root, name);
    assert.match(receipt.sourceHeads.private, /^[a-f0-9]{40}$/);
    assert.match(receipt.sourceHeads['.'], /^[a-f0-9]{40}$/);
});

test('a nested independent candidate repository cannot be hidden by declaring only public source', t => {
    const f = fixture(t);
    const nested = path.join(f.root, 'private');
    initialize(nested);
    const candidate = path.join(f.root, '.tmp/candidate');
    const nestedCandidate = path.join(candidate, 'private');
    git(f.root, 'worktree', 'add', '--quiet', '--detach', candidate);
    git(nested, 'worktree', 'add', '--quiet', '--detach', nestedCandidate);
    try {
        fs.writeFileSync(path.join(nestedCandidate, 'omitted.js'), 'unique private fix\n');
        git(nestedCandidate, 'add', 'omitted.js');
        commit(nestedCandidate, 'fix private file');
        f.write({ worktree: candidate });
        const delivery = captureTaskDelivery(f.root, name, { files });
        assert.ok(delivery.sourceRepositories.some(item => item.repository === 'private'));
        git(nested, 'worktree', 'remove', nestedCandidate);
        git(f.root, 'worktree', 'remove', candidate);
        assert.throws(() => closeCoordinationTask(f.root, name), /候选提交尚未完整合入原分支.*private/);
    } finally {
        if (fs.existsSync(nestedCandidate)) git(nested, 'worktree', 'remove', nestedCandidate);
        if (fs.existsSync(candidate)) git(f.root, 'worktree', 'remove', candidate);
    }
});

test('an ancestor commit cannot mask missing source at the time of closing', t => {
    const f = fixture(t);
    captureTaskDelivery(f.root, name, { files });
    const original = git(f.root, 'rev-parse', 'HEAD');
    fs.writeFileSync(path.join(f.root, 'source.js'), 'regression\n');
    commit(f.root, 'later source');
    git(f.root, 'merge-base', '--is-ancestor', original, 'HEAD');
    assert.throws(() => closeCoordinationTask(f.root, name), /尚未完整合入原分支/);
});

test('a completed task preserves historical proof without freezing future valid development', t => {
    const f = fixture(t);
    captureTaskDelivery(f.root, name, { files });
    closeCoordinationTask(f.root, name);
    fs.writeFileSync(path.join(f.root, 'source.js'), 'next task\n');
    commit(f.root, 'next task');
    assert.deepEqual(verifyReleaseCoordination(f.root, ['pc']), []);
});

test('a release worktree must contain the original-branch commit from a closed task', t => {
    const f = fixture(t);
    const release = path.join(f.root, '.tmp', 'release');
    git(f.root, 'worktree', 'add', '--quiet', '--detach', release);
    try {
        fs.writeFileSync(path.join(f.root, 'source.js'), 'accepted fix\n');
        commit(f.root, 'accept fix');
        captureTaskDelivery(f.root, name, { files });
        const { sourceHeads } = closeCoordinationTask(f.root, name);

        assert.throws(
            () => verifyReleaseCoordination(release, ['pc']),
            new RegExp(`发布候选未合入 .* ${sourceHeads['.']}`)
        );
        fs.writeFileSync(path.join(f.root, 'source.js'), 'later development\n');
        commit(f.root, 'continue development');
        git(release, 'merge', '--quiet', '--ff-only', git(f.root, 'rev-parse', 'HEAD'));
        assert.deepEqual(verifyReleaseCoordination(release, ['pc']), []);
    } finally {
        git(f.root, 'worktree', 'remove', release);
    }
});

test('a release worktree must independently include each repository from a closed task', t => {
    const f = fixture(t);
    const nested = path.join(f.root, 'private');
    initialize(nested);
    captureTaskDelivery(f.root, name, { files: [{ repository: 'private', path: 'source.js' }] });
    closeCoordinationTask(f.root, name);
    const release = path.join(f.root, '.tmp', 'release');
    const nestedRelease = path.join(release, 'private');
    git(f.root, 'worktree', 'add', '--quiet', '--detach', release);
    try {
        fs.mkdirSync(nestedRelease);
        assert.throws(() => verifyReleaseCoordination(release, ['pc']), /任务源码不是独立仓库：private/);
        git(nested, 'worktree', 'add', '--quiet', '--detach', nestedRelease);
        try {
            assert.deepEqual(verifyReleaseCoordination(release, ['pc']), []);
        } finally {
            git(nested, 'worktree', 'remove', nestedRelease);
        }
    } finally {
        git(f.root, 'worktree', 'remove', release);
    }
});

test('a recreated temporary path invalidates the historical cleanup receipt', t => {
    const f = fixture(t);
    const temporary = path.join(f.root, '.tmp/old-artifacts');
    captureTaskDelivery(f.root, name, { files, temporaryPaths: [temporary] });
    closeCoordinationTask(f.root, name);
    fs.mkdirSync(temporary);
    assert.throws(() => verifyReleaseCoordination(f.root, ['pc']), /临时目录仍存在/);
});

test('declaring complete or published manually cannot bypass an enrolled task closure', t => {
    const f = fixture(t);
    f.write({ state: 'complete' });
    assert.throws(() => verifyReleaseCoordination(f.root, ['pc']), /缺少执行回执/);
    f.write();
    captureTaskDelivery(f.root, name, { files });
    const record = JSON.parse(fs.readFileSync(f.record));
    fs.writeFileSync(f.record, JSON.stringify({ ...record, state: 'published' }));
    assert.throws(() => verifyReleaseCoordination(f.root, ['pc']), /缺少执行回执/);
});

test('non-standard status metadata receives a clear diagnostic without being rewritten', t => {
    const f = fixture(t);
    const record = JSON.parse(fs.readFileSync(f.record));
    delete record.state;
    record.status = 'developing';
    fs.writeFileSync(f.record, JSON.stringify(record));
    const original = fs.readFileSync(f.record, 'utf8');
    assert.throws(() => verifyReleaseCoordination(f.root, ['pc']), /未提供标准 state 字段.*status=developing/);
    assert.equal(fs.readFileSync(f.record, 'utf8'), original);
});

test('task manifest tampering, untracked files and dirty original files are rejected', t => {
    const f = fixture(t);
    captureTaskDelivery(f.root, name, { files });
    fs.writeFileSync(path.join(f.root, 'source.js'), 'unreviewed\n');
    assert.throws(() => closeCoordinationTask(f.root, name), /原工作区与已验收源码不一致/);
    fs.writeFileSync(path.join(f.root, 'new.js'), 'unique\n');
    captureTaskDelivery(f.root, name, { files: [{ path: 'new.js' }] });
    assert.throws(() => closeCoordinationTask(f.root, name), /尚未完整合入原分支/);
    const record = JSON.parse(fs.readFileSync(f.record));
    record.delivery.sourceFiles[0].sha256 = 'a'.repeat(64);
    fs.writeFileSync(f.record, JSON.stringify(record));
    assert.throws(() => closeCoordinationTask(f.root, name), /缺少完整源码交付指纹/);
});

test('explicit shared edits bind the accepted commit and preserve both staged and unstaged bytes', t => {
    const f = fixture(t);
    const target = path.join(f.root, 'source.js');
    fs.writeFileSync(target, 'accepted fix\n');
    commit(f.root, 'accept fix');
    const acceptedCommit = git(f.root, 'rev-parse', 'HEAD');
    const acceptedBlob = git(f.root, 'rev-parse', 'HEAD:source.js');
    fs.writeFileSync(target, 'other task staged\n');
    git(f.root, 'add', 'source.js');
    const stagedBlob = git(f.root, 'rev-parse', ':source.js');
    const sharedBytes = Buffer.from('other task staged\r\nother task unstaged\r\n');
    fs.writeFileSync(target, sharedBytes);
    const preserveWorkingCopy = { commit: acceptedCommit, sha256: sha256(sharedBytes) };
    const { sourceFiles } = captureTaskDelivery(f.root, name, { files: [{ ...files[0], preserveWorkingCopy }] });
    assert.equal(sourceFiles[0].gitBlob, acceptedBlob);
    assert.equal(sourceFiles[0].sha256, sha256('accepted fix\n'));
    assert.deepEqual(sourceFiles[0].preserveWorkingCopy, preserveWorkingCopy);

    fs.writeFileSync(target, 'other task staged\nother task unstaged\n');
    const beforeClose = fs.readFileSync(f.record);
    assert.throws(() => verifyTaskClosure(f.root, name), /明确保留的并行修改已改变/);
    assert.throws(() => closeCoordinationTask(f.root, name), /明确保留的并行修改已改变/);
    assert.deepEqual(fs.readFileSync(f.record), beforeClose);

    fs.writeFileSync(target, sharedBytes);
    verifyTaskClosure(f.root, name);
    assert.equal(closeCoordinationTask(f.root, name).sourceHeads['.'], acceptedCommit);
    assert.deepEqual(fs.readFileSync(target), sharedBytes);
    assert.equal(git(f.root, 'rev-parse', ':source.js'), stagedBlob);
    fs.writeFileSync(target, 'other task continues\n');
    assert.deepEqual(verifyReleaseCoordination(f.root, ['pc']), []);
});

test('shared edit proof rejects an abbreviated, noncommit, unrelated or outdated source', t => {
    const f = fixture(t);
    const original = git(f.root, 'rev-parse', 'HEAD');
    const target = path.join(f.root, 'source.js');
    fs.writeFileSync(target, 'accepted fix\n');
    commit(f.root, 'accept fix');
    const current = git(f.root, 'rev-parse', 'HEAD');
    const blob = git(f.root, 'rev-parse', 'HEAD:source.js');
    fs.writeFileSync(target, 'shared change\n');
    const capture = (commit, hash = sha256('shared change\n')) => captureTaskDelivery(f.root, name, {
        files: [{ ...files[0], preserveWorkingCopy: { commit, sha256: hash } }]
    });
    const initial = fs.readFileSync(f.record);
    assert.throws(() => capture(current.slice(0, 12)), /缺少完整提交号/);
    assert.throws(() => capture(blob), /提交不属于原分支/);
    assert.throws(() => capture(original), /与原分支当前提交内容不一致/);
    assert.throws(() => capture(current, sha256('unrelated\n')), /明确保留的并行修改已改变/);
    const detached = path.join(f.root, '.tmp', 'detached');
    git(f.root, 'worktree', 'add', '--quiet', '--detach', detached, original);
    try {
        fs.writeFileSync(path.join(detached, 'source.js'), 'accepted fix\n');
        commit(detached, 'same content on an unrelated commit');
        assert.throws(() => capture(git(detached, 'rev-parse', 'HEAD')), /提交不属于原分支/);
    } finally {
        git(f.root, 'worktree', 'remove', detached);
    }
    assert.deepEqual(fs.readFileSync(f.record), initial);
});

test('shared edit proof still checks actual source bytes in a registered candidate', t => {
    const f = fixture(t);
    const candidate = path.join(f.root, '.tmp', 'candidate');
    git(f.root, 'worktree', 'add', '--quiet', '--detach', candidate);
    try {
        const candidateFile = path.join(candidate, 'source.js');
        fs.writeFileSync(path.join(f.root, 'source.js'), 'shared edit\n');
        const preserveWorkingCopy = { commit: git(f.root, 'rev-parse', 'HEAD'), sha256: sha256('shared edit\n') };
        const selection = { files: [{ ...files[0], preserveWorkingCopy }], temporaryPaths: [candidate] };
        git(candidate, 'update-index', '--skip-worktree', 'source.js');
        fs.writeFileSync(candidateFile, 'candidate divergence\n');
        assert.throws(() => captureTaskDelivery(f.root, name, selection), /候选工作树源码与原分支已验收内容不一致/);
        fs.writeFileSync(candidateFile, 'base\n');
        git(candidate, 'update-index', '--no-skip-worktree', 'source.js');
        assert.doesNotThrow(() => captureTaskDelivery(f.root, name, selection));
    } finally {
        git(f.root, 'worktree', 'remove', candidate);
    }
    assert.doesNotThrow(() => closeCoordinationTask(f.root, name));
});

test('capture rejects another original branch, traversal paths and shared-root cleanup targets', t => {
    const f = fixture(t);
    f.write({ branch: 'candidate' });
    assert.throws(() => captureTaskDelivery(f.root, name, { files }), /原分支与主工作区/);
    f.write();
    assert.throws(() => captureTaskDelivery(f.root, name, { files: [{ path: '../outside.js' }] }), /文件路径无效/);
    assert.throws(() => captureTaskDelivery(f.root, name, { files, temporaryPaths: [path.join(f.root, '.tmp')] }), /共享临时根/);
    assert.throws(() => captureTaskDelivery(f.root, '../owned-task.json', { files }), /文件名无效/);
});

test('capture rejects source paths through junctions or symlinks', t => {
    const f = fixture(t);
    const directory = path.join(f.root, 'actual');
    const link = path.join(f.root, 'linked');
    fs.mkdirSync(directory);
    fs.writeFileSync(path.join(directory, 'source.js'), 'base\n');
    fs.symlinkSync(directory, link, process.platform === 'win32' ? 'junction' : 'dir');
    try {
        assert.throws(() => captureTaskDelivery(f.root, name, { files: [{ path: 'linked/source.js' }] }), /不允许符号链接/);
    } finally {
        if (process.platform === 'win32') fs.rmdirSync(link);
        else fs.unlinkSync(link);
    }
});

test('Git text checkout newline conversion does not lose the accepted source identity', t => {
    const f = fixture(t);
    git(f.root, 'config', 'core.autocrlf', 'true');
    captureTaskDelivery(f.root, name, { files });
    fs.writeFileSync(path.join(f.root, 'source.js'), 'base\r\n');
    assert.doesNotThrow(() => closeCoordinationTask(f.root, name));
});

test('an exact legacy CRLF blob retains its committed identity under autocrlf', t => {
    const f = fixture(t);
    const file = path.join(f.root, 'source.js');
    fs.writeFileSync(file, 'legacy\r\n');
    commit(f.root, 'preserve a legacy CRLF blob');
    const rawBlob = git(f.root, 'rev-parse', 'HEAD:source.js');
    git(f.root, 'config', 'core.autocrlf', 'true');
    const { sourceFiles } = captureTaskDelivery(f.root, name, { files });
    assert.equal(sourceFiles[0].gitBlob, rawBlob);
    assert.doesNotThrow(() => closeCoordinationTask(f.root, name));
    assert.deepEqual(fs.readFileSync(file), Buffer.from('legacy\r\n'));
});

test('an old pending file is not reused or deleted by another capture', t => {
    const f = fixture(t);
    const pending = `${f.record}.${process.pid}.next`;
    fs.writeFileSync(pending, 'another operation');
    assert.doesNotThrow(() => captureTaskDelivery(f.root, name, { files }));
    assert.equal(fs.readFileSync(pending, 'utf8'), 'another operation');
});

test('an exclusive pending-file collision preserves the existing file and original record', t => {
    const f = fixture(t);
    const original = fs.readFileSync(f.record, 'utf8');
    const writeFile = fs.writeFileSync;
    let pending;
    const mock = t.mock.method(fs, 'writeFileSync', function (file, content, options) {
        if (!pending && String(file).startsWith(`${f.record}.`) && String(file).endsWith('.next')) {
            pending = file;
            writeFile(file, 'another operation');
        }
        return writeFile(file, content, options);
    });
    try {
        assert.throws(() => captureTaskDelivery(f.root, name, { files }), { code: 'EEXIST' });
    } finally { mock.mock.restore(); }
    assert.equal(fs.readFileSync(pending, 'utf8'), 'another operation');
    assert.equal(fs.readFileSync(f.record, 'utf8'), original);
});

test('changing the full record after validation cannot be hidden by retaining its delivery hash', t => {
    const f = fixture(t);
    captureTaskDelivery(f.root, name, { files });
    const readFile = fs.readFileSync;
    const original = JSON.parse(readFile(f.record));
    let reads = 0;
    let updated = false;
    const mock = t.mock.method(fs, 'readFileSync', function (file, ...options) {
        const bytes = readFile(file, ...options);
        if (String(file) === f.record && ++reads === 4) {
            fs.writeFileSync(f.record, JSON.stringify({ ...original, state: 'developing' }));
            updated = true;
        }
        return bytes;
    });
    try {
        assert.throws(() => closeCoordinationTask(f.root, name), /记录.*变化|记录.*更新/);
    } finally { mock.mock.restore(); }
    assert.equal(updated, true);
    assert.equal(JSON.parse(fs.readFileSync(f.record)).state, 'developing');
    assert.equal(fs.existsSync(`${f.record}.lock`), false);
});

test('a competing process cannot close the task while capture owns its shared record lock', t => {
    const f = fixture(t);
    captureTaskDelivery(f.root, name, { files });
    const rename = fs.renameSync;
    let child;
    const mock = t.mock.method(fs, 'renameSync', function (from, to) {
        if (String(to) === f.record) {
            child = spawnSync(process.execPath, [tool, f.root, `--task-close=${name}`],
                { encoding: 'utf8', timeout: 10000, windowsHide: true });
        }
        return rename(from, to);
    });
    try { captureTaskDelivery(f.root, name, { files }); }
    finally { mock.mock.restore(); }
    assert.equal(child.status, 1);
    assert.match(child.stderr, /任务协调记录正被其它操作占用/);
    assert.equal(JSON.parse(fs.readFileSync(f.record)).state, 'validated-local');
    assert.equal(fs.existsSync(`${f.record}.lock`), false);
});

test('an unknown existing record lock fails closed and is never reclaimed', t => {
    const f = fixture(t);
    captureTaskDelivery(f.root, name, { files });
    const lock = `${f.record}.lock`;
    fs.mkdirSync(lock);
    fs.writeFileSync(path.join(lock, 'owner.json'), 'unknown');
    assert.throws(() => closeCoordinationTask(f.root, name), /未知或遗留锁不得自动抢占/);
    assert.equal(fs.readFileSync(path.join(lock, 'owner.json'), 'utf8'), 'unknown');
});

test('CLI verifies closure failure without marking the task complete', t => {
    const f = fixture(t);
    fs.writeFileSync(path.join(f.root, 'source.js'), 'unique\n');
    captureTaskDelivery(f.root, name, { files });
    const result = spawnSync(process.execPath, [tool, f.root, `--task-close=${name}`],
        { encoding: 'utf8', timeout: 10000, windowsHide: true });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /尚未完整合入原分支/);
    assert.equal(JSON.parse(fs.readFileSync(f.record)).state, 'validated-local');
});

test('批量读取跨页的中文路径与方括号文件，逐项复核实际提交', t => {
    const f = fixture(t);
    const files = Array.from({ length: 35 }, (_, i) => ({ repository: '.', path: `回执[${i}].txt` }));
    for (const file of files) fs.writeFileSync(path.join(f.root, file.path), file.path);
    git(f.root, 'add', '--', '.');
    commit(f.root, 'tracked batch');
    captureTaskDelivery(f.root, name, { files });
    verifyTaskClosure(f.root, name);
    fs.writeFileSync(path.join(f.root, files.at(-1).path), 'changed in second batch');
    git(f.root, 'add', '--', `:(literal)${files.at(-1).path}`);
    commit(f.root, 'change last blob');
    assert.throws(() => verifyTaskClosure(f.root, name), /尚未完整合入原分支/);
});


test('发行核验只在同一轮复用分支读数，每个后续渠道都重新检查交付提交', t => {
    const f = fixture(t);
    const earlier = git(f.root, 'rev-parse', 'HEAD');
    fs.writeFileSync(path.join(f.root, 'source.js'), 'published change\n');
    commit(f.root, 'published change');
    captureTaskDelivery(f.root, name, { files });
    closeCoordinationTask(f.root, name);
    assert.deepEqual(verifyReleaseCoordination(f.root, ['pc']), []);
    const candidate = path.join(f.root, '.tmp', 'previous-channel');
    git(f.root, 'worktree', 'add', '--detach', candidate, earlier);
    try {
        assert.throws(() => verifyReleaseCoordination(candidate, ['pc']), /发布候选未合入/);
        git(candidate, 'merge', '--ff-only', git(f.root, 'rev-parse', 'HEAD'));
        assert.deepEqual(verifyReleaseCoordination(candidate, ['pc']), []);
    } finally { git(f.root, 'worktree', 'remove', candidate); }
});

test('批量提交图拒绝兄弟分支，合并后能识别第二父提交', t => {
    const f = fixture(t);
    const common = git(f.root, 'rev-parse', 'HEAD');
    fs.writeFileSync(path.join(f.root, 'source.js'), 'published change\n');
    commit(f.root, 'published change');
    captureTaskDelivery(f.root, name, { files });
    closeCoordinationTask(f.root, name);
    const candidate = path.join(f.root, '.tmp', 'sibling');
    git(f.root, 'worktree', 'add', '--detach', candidate, common);
    try {
        fs.writeFileSync(path.join(candidate, 'sibling.js'), 'independent\n');
        git(candidate, 'add', 'sibling.js');
        git(candidate, 'commit', '-m', 'sibling');
        assert.throws(() => verifyReleaseCoordination(candidate, ['pc']), /发布候选未合入/);
        git(candidate, 'merge', '--no-ff', '-m', 'combined', 'main');
        assert.deepEqual(verifyReleaseCoordination(candidate, ['pc']), []);
    } finally {
        git(f.root, 'worktree', 'remove', candidate);
    }
});

test('发行核验遇到一次旁路工作树变更时完整重读，持续变化或新增待验收任务仍阻止上传', t => {
    const f = fixture(t);
    const retired = path.join(f.root, '.tmp', 'closed-source');
    const other = path.join(f.root, '.tmp', 'parallel-task');
    captureTaskDelivery(f.root, name, { files, temporaryPaths: [retired] });
    closeCoordinationTask(f.root, name);
    const exists = fs.existsSync;
    let visits = 0;
    let mutate;
    // 在读取 Git 登记后、复核临时路径时触发并行操作，避免依赖定时器碰撞。
    const probe = t.mock.method(fs, 'existsSync', file => {
        if (file === retired) mutate(++visits);
        return exists(file);
    });
    try {
        mutate = visit => {
            if (visit === 1) git(f.root, 'worktree', 'add', '--quiet', '--detach', other);
        };
        assert.deepEqual(verifyReleaseCoordination(f.root, ['pc']), []);
        assert.equal(visits, 2);

        visits = 0;
        mutate = visit => git(f.root, 'worktree', visit === 1 ? 'lock' : 'unlock', other);
        assert.throws(() => verifyReleaseCoordination(f.root, ['pc']), /交付核验期间/);
        assert.equal(visits, 2);

        visits = 0;
        mutate = visit => {
            if (visit !== 1) return;
            git(f.root, 'worktree', 'remove', other);
            fs.writeFileSync(path.join(path.dirname(f.record), 'new-task.json'),
                JSON.stringify({ state: 'developing', channels: ['pc'] }));
        };
        assert.throws(() => verifyReleaseCoordination(f.root, ['pc']), /同批任务尚未完成验收/);
    } finally {
        probe.mock.restore();
        if (exists(other)) {
            if (git(f.root, 'worktree', 'list', '--porcelain').includes('\nlocked')) {
                git(f.root, 'worktree', 'unlock', other);
            }
            git(f.root, 'worktree', 'remove', other);
        }
    }
});
