import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { snapshotReleaseComposition } from '../Microi.Server/tools/release-composition.mjs';

export const root = fs.realpathSync(new URL('../', import.meta.url));
export const directory = path.join(root, 'guanceyun');
export const apiProject = path.join(root, 'Microi.Server/Microi.net.Api');
export const client = path.join(root, 'Microi.Client');
export const runtimeRecipe = path.join(apiProject, 'Dockerfile.runtime');
export const clientRecipe = path.join(client, 'bin/Release/Dockerfile');
export const nginxConfig = path.join(client, 'bin/Release/default.conf');
export const publicTemplate = path.join(apiProject, 'appsettings.json');
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export const fingerprint = file => {
    const info = fs.lstatSync(file);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error(`需要普通文件 ${file}`);
    return sha256(fs.readFileSync(file));
};
export const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));

const remote = 'https://gitee.com/ITdos/microi.net.git';
const master = 'refs/heads/master';
const sourceRepositories = [
    'Microi.Server/Microi.net',
    'Microi.Server/Microi.AI',
    'Microi.Server/Microi.MCP',
    'Microi.Server/Microi.WorkFlow',
    'Microi.Server/Microi.Vision',
    'Microi.Client/src/views/webos',
];
const versionPattern = /^\d+\.\d+\.\d+$/;
const imageVersionPattern = /^\d+\.\d+\.\d+(?:-guance\.[1-9]\d*)?$/;

export function releasePlan(platformVersion, webVersion, revision) {
    if (!versionPattern.test(platformVersion) || platformVersion !== webVersion) {
        throw new Error('API 和 Web 须使用同一个吾码统一版本');
    }
    if (!versionPattern.test(revision?.platformVersion)
        || !Number.isSafeInteger(revision?.imageRevision) || revision.imageRevision < 1) {
        throw new Error('观测云镜像修订配置无效');
    }
    const imageVersion = revision.platformVersion === platformVersion
        ? `${platformVersion}-guance.${revision.imageRevision}` : platformVersion;
    return {
        platformVersion,
        imageVersion,
        images: { api: 'microi-api-guance', web: 'microi-web-guance' },
        tags: [`v${imageVersion}`, 'latest'],
    };
}

export function readPlan() {
    const properties = fs.readFileSync(path.join(root, 'Microi.Server/Directory.Build.props'), 'utf8');
    const versions = [...properties.matchAll(/<MicroiNetVersion>(\d+\.\d+\.\d+)<\/MicroiNetVersion>/g)];
    if (versions.length !== 1) throw new Error('无法读取唯一的 MicroiNetVersion');
    return releasePlan(versions[0][1], readJson(path.join(client, 'package.json')).version,
        readJson(path.join(directory, 'image-revision.json')));
}

export function releaseBash(environment = process.env) {
    if (environment.MICROI_GUANCE_BASH) return environment.MICROI_GUANCE_BASH;
    if (process.platform !== 'win32') return 'bash';
    // Windows 的系统 bash 可能指向 WSL，DLL 加密脚本需要能访问原生构建路径的 Git Bash。
    const gitLocation = execFileSync('where.exe', ['git'], { encoding: 'utf8', windowsHide: true }).trim().split(/\r?\n/)[0];
    const candidates = [
        path.resolve(path.dirname(gitLocation), '../bin/bash.exe'),
        environment.ProgramFiles && path.join(environment.ProgramFiles, 'Git/bin/bash.exe'),
        environment.LOCALAPPDATA && path.join(environment.LOCALAPPDATA, 'Programs/Git/bin/bash.exe'),
    ];
    const bash = candidates.find(file => file && fs.existsSync(file));
    if (!bash) throw new Error('请安装 Git Bash，或用 MICROI_GUANCE_BASH 指定其位置');
    return bash;
}

export function runtimeDockerfile(baseRecipe, tracerRecipe, environmentRecipe) {
    // 保留 master 的基础镜像选择和应用层。探针层放在 COPY publish 前，业务更新可以复用探针缓存。
    const copies = [...baseRecipe.matchAll(/^COPY[ \t]+publish\/[ \t]+\/app[ \t]*$/gm)];
    if (copies.length !== 1) throw new Error('无法定位主线 API Dockerfile 的唯一 publish 层');
    const index = copies[0].index;
    return `${baseRecipe.slice(0, index)}${tracerRecipe.trimEnd()}\n\n${environmentRecipe.trimEnd()}\n\n${baseRecipe.slice(index)}`;
}

export function derivedDockerfile(base, version, environmentRecipe) {
    if (!/^[a-z0-9][a-z0-9./:_-]*@sha256:[a-f0-9]{64}$/.test(base) || !imageVersionPattern.test(version)) {
        throw new Error('离线基础镜像须按 sha256 摘要指定');
    }
    return [
        `FROM ${base}`,
        'COPY tracer/ /opt/datadog/',
        environmentRecipe.replace('ARG MICROI_GUANCE_IMAGE_VERSION=', `ARG MICROI_GUANCE_IMAGE_VERSION=${version}`).trimEnd(),
        '',
    ].join('\n');
}

function git(checkout, args) {
    return execFileSync('git', ['--no-replace-objects', '-C', checkout, ...args], {
        encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 4 * 1024 * 1024,
        env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never' },
    }).trim();
}

export function verifyMaster(head) {
    assert.equal(git(root, ['ls-remote', '--exit-code', '--heads', remote, master]), `${head}\t${master}`,
        '发布工作树 HEAD 须与 Gitee 当前 master 一致');
}

export async function freezeInputs(configFile, smokeFile) {
    const repositories = { '.': root, ...Object.fromEntries(sourceRepositories.map(name => [name, path.join(root, name)])) };
    const commits = {};
    for (const [name, checkout] of Object.entries(repositories)) {
        assert.equal(fs.realpathSync(git(checkout, ['rev-parse', '--show-toplevel'])), checkout,
            `缺少独立源码目录 ${name}`);
        assert.equal(git(checkout, ['status', '--porcelain', '--untracked-files=normal']), '', `提交外改动存在于 ${name}`);
        commits[name] = git(checkout, ['rev-parse', 'HEAD^{commit}']);
    }
    // 前端 postinstall 会为本机配置设置 skip-worktree。发布仍须验证这份实际编译输入。
    const clientConfig = 'Microi.Client/src/config.json';
    assert.equal(git(root, ['hash-object', `--path=${clientConfig}`, clientConfig]),
        git(root, ['rev-parse', `HEAD:${clientConfig}`]), 'Web 构建配置与提交内容不一致');
    const lockFile = path.join(client, 'package-lock.json');
    const manifest = readJson(path.join(client, 'package.json'));
    const lock = readJson(lockFile);
    const installed = readJson(path.join(client, 'node_modules/.package-lock.json'));
    for (const group of ['dependencies', 'devDependencies', 'optionalDependencies']) {
        assert.deepEqual(lock.packages?.['']?.[group] ?? {}, manifest[group] ?? {}, `Web lockfile ${group} differs`);
    }
    for (const [name, actual] of Object.entries(installed.packages)) {
        assert.equal(actual.integrity, lock.packages[name]?.integrity, `安装的依赖摘要与 lockfile 不符 ${name}`);
        assert.equal(actual.version, lock.packages[name]?.version, `安装的依赖版本与 lockfile 不符 ${name}`);
    }
    const composition = await snapshotReleaseComposition(root);
    return {
        commits,
        clientLock: fingerprint(lockFile),
        installedClientLock: fingerprint(path.join(client, 'node_modules/.package-lock.json')),
        clientConfiguration: fingerprint(path.join(root, clientConfig)),
        configSha256: fingerprint(configFile),
        smokeConfigSha256: fingerprint(smokeFile),
        composition,
    };
}
