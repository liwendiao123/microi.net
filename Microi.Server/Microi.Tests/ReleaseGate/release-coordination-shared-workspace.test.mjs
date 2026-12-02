import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
    captureTaskDelivery, closeCoordinationTask, verifyReleaseCoordination
} from '../../tools/release-coordination.mjs';

const workspace = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const temporaryRoot = path.join(workspace, '.tmp');
const git = (root, ...args) => execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8', windowsHide: true, timeout: 10000
}).trim();
const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

test('shared primary closes its committed source without adopting 441 other tasks staged, modified and untracked files', t => {
    fs.mkdirSync(temporaryRoot, { recursive: true });
    const root = fs.mkdtempSync(path.join(temporaryRoot, 'coordination-shared-workspace-test-'));
    t.after(() => {
        // 只回收本测试独占夹具；不清理共享 .tmp、源码或其它任务的 Git 工作树。
        const relative = path.relative(fs.realpathSync(temporaryRoot), fs.realpathSync(root));
        assert.ok(relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
        fs.rmSync(root, { recursive: true });
    });
    git(root, 'init', '--quiet', '--initial-branch=main');
    git(root, 'config', 'core.autocrlf', 'false');
    fs.writeFileSync(path.join(root, '.gitignore'), '.tmp/\n');
    fs.writeFileSync(path.join(root, 'owned.js'), 'accepted own source\n');
    fs.writeFileSync(path.join(root, 'other-0.js'), 'previous source\n');
    // 220 份逻辑文件共享同一个初始 Blob。用 Git 原生索引输入构造提交，
    // 免得 Windows 为字节一致的夹具逐个创建、扫描及读取工作文件。
    const baseline = git(root, 'hash-object', '-w', 'other-0.js');
    git(root, 'add', '.gitignore', 'owned.js');
    const initialEntries = Array.from({ length: 220 }, (_, index) => `100644 ${baseline}\tother-${index}.js\n`);
    execFileSync('git', ['-C', root, 'update-index', '--index-info'], {
        input: initialEntries.join(''), windowsHide: true, timeout: 10000
    });
    git(root, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
        'commit', '--quiet', '-m', 'accepted own source');
    const acceptedHead = git(root, 'rev-parse', 'HEAD');
    const otherFiles = [];
    for (let index = 0; index < 220; index++) {
        const file = path.join(root, `other-${index}.js`);
        fs.writeFileSync(file, 'another task tracked modification\n');
        otherFiles.push(file);
    }
    for (let index = 0; index < 221; index++) {
        const file = path.join(root, `untracked-${index}.js`);
        fs.writeFileSync(file, 'another task unique untracked source\n');
        otherFiles.push(file);
    }
    git(root, 'add', 'other-0.js');
    const before = {
        status: git(root, 'status', '--porcelain', '--untracked-files=all'),
        index: git(root, 'ls-files', '-s'),
        hashes: otherFiles.map(digest)
    };
    assert.equal(before.status.split('\n').length, 441);
    assert.match(before.status, /^M {2}other-0\.js$/m);
    assert.match(before.status, /^\?\? untracked-0\.js$/m);
    const record = path.join(root, '.tmp/microi-release-coordination/own.json');
    fs.mkdirSync(path.dirname(record), { recursive: true });
    fs.writeFileSync(record, JSON.stringify({
        taskId: 'owned-task', workspace: root, worktree: root, originalBranch: 'main',
        channels: ['pc'], state: 'validated-local'
    }));
    const delivery = captureTaskDelivery(root, 'own.json', { files: [{ path: 'owned.js' }] });
    assert.deepEqual(delivery.sourceFiles.map(item => item.path), ['owned.js']);
    const completion = closeCoordinationTask(root, 'own.json');
    assert.equal(completion.sourceHeads['.'], acceptedHead);
    assert.deepEqual(verifyReleaseCoordination(root, ['pc']), []);
    assert.equal(git(root, 'rev-parse', 'HEAD'), acceptedHead, 'closure must not commit another task source');
    assert.equal(git(root, 'status', '--porcelain', '--untracked-files=all'), before.status);
    assert.equal(git(root, 'ls-files', '-s'), before.index, 'closure must not stage or unstage another task source');
    assert.deepEqual(otherFiles.map(digest), before.hashes, 'all other task bytes must remain unchanged');
});
