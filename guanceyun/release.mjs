import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { acquireReleaseLock, releaseReleaseLock, releaseWorktrees } from '../Microi.Server/tools/release-lock.mjs';
import { createReleaseScratch, cleanupReleaseScratch } from '../Microi.Server/tools/release-scratch.mjs';
import { startRuntime, loadProfile, stopRuntime } from '../Microi.Server/tools/platform-release-runtime.mjs';
import { verifyPublishedConfig } from '../Microi.Server/tools/release-smoke-config.mjs';
import { capturePlain, verifyEncrypted, verifyFinal } from '../Microi.Server/tools/release-encryption.mjs';
import { verifyApiImage } from '../Microi.Server/tools/release-image-verification.mjs';
import { verifyClientImage } from '../Microi.Server/tools/release-client-image-verification.mjs';
import { verifyLoadedBuild } from '../Microi.Server/tools/release-built-image-identity.mjs';
import { assertCompositionArtifacts } from '../Microi.Server/tools/release-composition.mjs';
import { captureDockerPlan, inspectDockerRemote, recheckDockerPlan, writeDockerPublicationReceipt } from '../Microi.Server/tools/release-remote-collision.mjs';
import { copyOnlineAiMcpRuntime } from '../Microi.Server/tools/online-ai-mcp-runtime.mjs';
import {
    root, directory, apiProject, client, runtimeRecipe, clientRecipe, nginxConfig, publicTemplate,
    sha256, fingerprint, readJson, readPlan, freezeInputs, verifyMaster, releaseBash, runtimeDockerfile, derivedDockerfile,
    verifyPriorWebBuild,
} from './inputs.mjs';
import { smokeApi, smokeTrace, smokeWeb } from './smoke.mjs';

const traceRecipe = fs.readFileSync(path.join(directory, 'Dockerfile.tracer'), 'utf8');
const traceEnvironment = fs.readFileSync(path.join(directory, 'Dockerfile.env'), 'utf8');
const docker = (args, options = {}) => execFileSync('docker', args, {
    encoding: 'utf8', windowsHide: true, timeout: 60000, ...options,
});
const inspect = image => JSON.parse(docker(['image', 'inspect', image, '--format', '{{json .}}']));
const writeJson = (file, value) => {
    const pending = `${file}.${randomUUID()}.pending`;
    fs.writeFileSync(pending, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    fs.renameSync(pending, file);
};

class ReleaseInterrupted extends Error {}

async function release(plan, gate, webReceipt) {
    const { artifactFiles, verifySmokeReceipt } = await import('../Microi.Server/tools/release-artifact.mjs');
    const main = releaseWorktrees(root)[0];
    const configFile = path.resolve(process.env.MICROI_RELEASE_CONFIG_FILE
        || path.join(main, 'Microi一键编译发布配置.json'));
    const profileFile = path.resolve(process.env.MICROI_PLATFORM_RELEASE_PROFILE
        || path.join(main, '.microi-e2e/platform-release/profile.json'));
    const profile = loadProfile(root, profileFile);
    const bash = releaseBash();
    const config = readJson(configFile);
    assert.match(config.Region ?? '', /^[a-z][a-z0-9-]*$/);
    assert.match(config.Namespace ?? '', /^[a-z0-9][a-z0-9_-]*$/);
    assert.ok(config.Username && config.Password, 'Docker 私有仓库配置缺少凭据');
    const registry = `registry.cn-${config.Region}.aliyuncs.com`;
    const prefix = `${registry}/${config.Namespace}`;
    const inputs = await freezeInputs(configFile, profile.paths.apiSettings);
    verifyMaster(inputs.commits['.']);
    fs.mkdirSync(gate, { recursive: true });
    assert.equal(fs.realpathSync(gate), gate, '发布记录目录须使用真实路径');
    const candidateFile = path.join(gate, 'candidate.json');
    const sessionFile = path.join(gate, 'session.json');
    const priorWeb = webReceipt ? verifyPriorWebBuild(path.resolve(webReceipt), { plan, inputs }) : null;
    const sessionPlan = { plan, prefix, inputs, priorWeb };
    const candidate = fs.existsSync(candidateFile) ? readJson(candidateFile) : sessionPlan;
    assert.deepEqual(candidate, sessionPlan, '发布候选发生变化，请使用新目录保留原回执');
    const candidateHash = sha256(JSON.stringify(candidate));
    const session = fs.existsSync(sessionFile) ? readJson(sessionFile) : {
        candidateHash, startedAt: new Date().toISOString(), stages: {},
    };
    assert.equal(session.candidateHash, candidateHash);
    const token = randomUUID();
    const acquired = [];
    const signalState = { name: '', child: null };
    const interrupt = name => {
        signalState.name = name;
        signalState.child?.kill();
    };
    const onInterrupt = () => interrupt('SIGINT');
    const onTerminate = () => interrupt('SIGTERM');
    function run(executable, args, { cwd = root, env = process.env } = {}) {
        if (signalState.name) throw new ReleaseInterrupted('观测云发布已停止');
        return new Promise((resolve, reject) => {
            const child = spawn(executable, args, { cwd, env, stdio: 'inherit', windowsHide: true });
            signalState.child = child;
            child.once('error', reject);
            child.once('close', code => {
                signalState.child = null;
                if (signalState.name) reject(new ReleaseInterrupted('观测云发布已停止'));
                else if (code === 0) resolve();
                else reject(new Error(`${path.basename(executable)} ${args[0]} 退出码 ${code}`));
            });
        });
    }
    function save(stage, evidence) {
        session.stages[stage] = evidence;
        writeJson(sessionFile, session);
    }
    async function buildImage(kind, context, argumentsForBuild, scratch) {
        const tag = `${plan.images[kind]}:build-${token.slice(0, 12)}`;
        const iidFile = path.join(scratch, `${kind}.iid`);
        await run('docker', ['build', '--platform', 'linux/amd64', '--pull', '--load', '--provenance=false',
            '--sbom=false', '--iidfile', iidFile, '-t', tag, ...argumentsForBuild, context]);
        const identity = verifyLoadedBuild(iidFile, tag, inspect);
        save(`${kind}Image`, { tag, imageId: identity.imageId });
        return identity.imageId;
    }
    async function artifact(kind, context, smoke) {
        const files = await artifactFiles(context, kind === 'api' ? 'api' : 'client');
        if (kind === 'api') {
            const imageFiles = Object.fromEntries(Object.entries(files).filter(([name]) => !name.startsWith('publish/logs/')));
            verifySmokeReceipt(smoke, imageFiles);
            assertCompositionArtifacts(candidate.inputs.composition ?? {}, imageFiles);
            return imageFiles;
        } else {
            assert.equal(files['dist/index.html'], smoke.indexSha256);
            assert.equal(files[`dist${smoke.entry}`], smoke.entrySha256);
        }
        return files;
    }
    // Context 只消费本次已验收的应用制品和配方。普通 Dockerfile、构建产物和发布开关保持独立。
    let scratch;
    let control;
    let completed = false;
    process.on('SIGINT', onInterrupt);
    process.on('SIGTERM', onTerminate);
    try {
        for (const name of ['api', 'pc']) {
            acquireReleaseLock(root, name, process.pid, token);
            acquired.push(name);
        }
        writeJson(candidateFile, candidate);
        if (!fs.existsSync(sessionFile)) writeJson(sessionFile, session);
        console.log(`观测云 ${plan.tags.join(' / ')}，源码 ${inputs.commits['.']}，构建和冒烟。`);
        const tagged = {};
        for (const [kind, imageName] of Object.entries(plan.images)) {
            tagged[kind] = {};
            for (const tag of plan.tags) {
                const fullName = `${prefix}/${imageName}:${tag}`;
                const current = inspectDockerRemote(fullName);
                const existing = session.stages[fullName];
                if (existing) assert.equal(current.digest, existing.digest, `远端标签已变化 ${fullName}`);
                if (tag !== 'latest' && current.state === 'present' && !existing
                    && current.digest !== session.stages[`${kind}Image`]?.imageId) {
                    throw new Error(`固定标签已存在 ${fullName}`);
                }
                tagged[kind][tag] = current;
            }
        }
        const finalReceipt = path.join(gate, 'registry-readback.json');
        if (fs.existsSync(finalReceipt)) {
            const verified = readJson(finalReceipt);
            const allTags = Object.values(plan.images).flatMap(image => plan.tags.map(tag => `${prefix}/${image}:${tag}`));
            assert.equal(verified.sourceCommit, inputs.commits['.']);
            assert.deepEqual(verified.results.map(row => row.tag).sort(), allTags.sort());
            for (const row of verified.results) {
                assert.equal(inspectDockerRemote(row.tag).digest, row.digest);
                assert.equal(row.digest, session.stages[row.tag]?.digest);
                console.log(`已回读 ${row.tag} @ ${row.digest}`);
            }
            return;
        }
        const started = Date.now();
        const buildState = session.stages.build;
        const buildRoot = buildState ? buildState.directory : createReleaseScratch(gate);
        assert.equal(path.dirname(buildRoot), gate);
        assert.match(path.basename(buildRoot), /^release-scratch-[A-Za-z0-9]+$/);
        scratch = buildRoot;
        const apiContext = path.join(scratch, 'api');
        const webContext = path.join(scratch, 'web');
        const publish = path.join(apiContext, 'publish');
        const dist = path.join(webContext, 'dist');
        const encryption = path.join(scratch, 'api-encryption.json');
        const node = profile.paths.nodeExecutable;
        let apiSmoke;
        let webSmoke;
        if (buildState) {
            apiSmoke = readJson(path.join(scratch, 'api-smoke.json'));
            webSmoke = readJson(path.join(scratch, 'web-smoke.json'));
            verifyPublishedConfig(publish, publicTemplate);
            verifyFinal(publish, encryption, { persist: false });
            assert.equal(fingerprint(encryption), buildState.encryptionSha256);
            assert.equal(sha256(JSON.stringify(await artifact('api', apiContext, apiSmoke))), buildState.apiSha256);
            assert.equal(sha256(JSON.stringify(await artifact('web', webContext, webSmoke))), buildState.webSha256);
            console.log('已回读并复用本次编译和冒烟产物。');
        } else {
            fs.mkdirSync(apiContext);
            fs.mkdirSync(webContext);
            fs.writeFileSync(path.join(apiContext, 'Dockerfile'),
                runtimeDockerfile(fs.readFileSync(runtimeRecipe, 'utf8').replace(/\r\n/g, '\n'), traceRecipe, traceEnvironment));
            fs.copyFileSync(path.join(directory, 'install-tracer.cjs'), path.join(apiContext, 'install-tracer.cjs'));
            fs.copyFileSync(path.join(directory, 'api.dockerignore'), path.join(apiContext, '.dockerignore'));
            fs.copyFileSync(clientRecipe, path.join(webContext, 'Dockerfile'));
            fs.copyFileSync(nginxConfig, path.join(webContext, 'default.conf'));
            const buildGuard = path.join(client, 'scripts/build-with-memory-guard.mjs');
            if (priorWeb) {
                assert.deepEqual(verifyPriorWebBuild(path.resolve(webReceipt), candidate), priorWeb);
                console.log(`已复用逐文件验收的 Web 产物，${priorWeb.fileCount} 个文件。`);
            } else {
                console.log('编译 Web。');
                await run(node, [buildGuard], { cwd: client });
            }
            fs.cpSync(path.join(client, 'bin/Release/dist'), dist, { recursive: true });
            webSmoke = await smokeWeb(dist);
            writeJson(path.join(scratch, 'web-smoke.json'), webSmoke);
            console.log(`Web 冒烟通过 ${webSmoke.entry}。`);

            console.log('编译 API 并打包在线 AI MCP。');
            await run(node, ['Microi.Server/OfficialApplications/Resource/prepare-platform-service-dist.mjs']);
            const buildOptions = ['-c', 'Release', '-m:1', '-nodeReuse:false', '-p:UseSharedCompilation=false',
                '-p:GeneratePackageOnBuild=false', '-p:ShouldUnsetParentConfigurationAndPlatform=false', '--nologo', '-v:q'];
            const buildEnvironment = { ...process.env,
                CscEnvironment: process.env.CscEnvironment
                    || 'DOTNET_PROCESSOR_COUNT=2;DOTNET_gcServer=0;DOTNET_DefaultStackSize=400000' };
            await run('dotnet', ['publish', path.join(apiProject, 'Microi.net.Api.csproj'), ...buildOptions,
                '-p:DebugType=None', '-p:DebugSymbols=false', '-o', publish], { env: buildEnvironment });
            const mcpStage = path.join(scratch, 'mcp');
            const mcpSource = path.join(root, 'microi.mcp');
            fs.mkdirSync(mcpStage);
            for (const name of ['package.json', 'package-lock.json', 'tsconfig.json']) {
                fs.copyFileSync(path.join(mcpSource, name), path.join(mcpStage, name));
            }
            fs.cpSync(path.join(mcpSource, 'src'), path.join(mcpStage, 'src'), { recursive: true });
            const npm = path.join(path.dirname(node), 'node_modules/npm/bin/npm-cli.js');
            const npmRun = async args => {
                if (fs.existsSync(npm)) await run(node, [npm, ...args], { cwd: mcpStage });
                else if (process.platform !== 'win32') await run('npm', args, { cwd: mcpStage });
                else throw new Error('请使用包含 npm-cli.js 的 Node 发行版');
            };
            await npmRun(['ci', '--include=dev', '--ignore-scripts', '--prefer-offline']);
            await npmRun(['run', 'build']);
            await npmRun(['prune', '--omit=dev', '--ignore-scripts']);
            copyOnlineAiMcpRuntime(mcpStage, path.join(publish, 'ai-mcp'));
            for (const file of fs.readdirSync(publish, { recursive: true, withFileTypes: true })) {
                if (file.isFile() && /\.pdb$/i.test(file.name)) fs.unlinkSync(path.join(file.parentPath, file.name));
            }
            verifyPublishedConfig(publish, publicTemplate);
            capturePlain(publish, encryption);
            await run(bash, ['Microi.Server/Microi.net/License/scripts/encrypt-dll.sh', publish]);
            verifyEncrypted(publish, encryption);
            try {
                control = await startRuntime(root, gate, profileFile, process.pid);
                const osClient = readJson(profile.paths.apiSettings).AppSettings.OsClient;
                apiSmoke = await smokeApi({
                    publish, smokeFile: profile.paths.apiSettings, smokePort: profile.ports.smoke,
                    osClient, scratch, environment: { ...process.env, MICROI_PLATFORM_RUNTIME_CONTROL: control }, run,
                });
            } finally {
                if (control) {
                    await stopRuntime(control);
                    control = undefined;
                }
            }
            save('build', { directory: scratch, encryptionSha256: fingerprint(encryption),
                apiSha256: sha256(JSON.stringify(await artifact('api', apiContext, apiSmoke))),
                webSha256: sha256(JSON.stringify(await artifact('web', webContext, webSmoke))) });
        }
        await run('docker', ['version', '--format', 'Docker {{.Server.Os}}/{{.Server.Arch}}']);
        try {
            docker(['login', registry, '--username', config.Username, '--password-stdin'], {
                input: config.Password, stdio: ['pipe', 'ignore', 'pipe'],
            });
        } catch {
            throw new Error('观测云发布仓库登录失败');
        }
        const apiImage = session.stages.apiImage?.imageId ?? await buildImage('api', apiContext, [
            '--build-arg', `MICROI_ASPNET_IMAGE=${prefix}/dotnet-aspnet:11.0.0`,
            '--build-arg', `MICROI_GUANCE_IMAGE_VERSION=${plan.imageVersion}`,
        ], scratch);
        const webImage = session.stages.webImage?.imageId ?? await buildImage('web', webContext, [
            '--build-arg', `MICROI_NGINX_IMAGE=${prefix}/nginx:acs-sample-20260909`,
        ], scratch);
        assert.equal(inspect(apiImage).Id, apiImage);
        assert.equal(inspect(webImage).Id, webImage);
        const images = { api: apiImage, web: webImage };
        if (!session.stages.imagesVerified) {
            console.log('校验最终 API/Web 镜像，验证两条 Tracer 上报路径。');
            const apiProof = verifyApiImage(apiImage, publish, publicTemplate, encryption);
            const webArtifact = path.join(scratch, 'web-artifact.json');
            writeJson(webArtifact, { schema: 1, candidate, files: await artifact('web', webContext, webSmoke) });
            const webProof = verifyClientImage(webImage, webArtifact, candidateFile);
            const trace = await smokeTrace(apiImage, plan.imageVersion, gate, run);
            const proofFile = path.join(gate, 'smoke.json');
            writeJson(proofFile, { apiSmoke, webSmoke, trace, apiImage, webImage,
                apiConfig: apiProof.configuration, webFilesVerified: webProof.filesVerified });
            save('imagesVerified', { images, sha256: fingerprint(proofFile) });
        } else {
            assert.deepEqual(session.stages.imagesVerified.images, images);
            assert.equal(fingerprint(path.join(gate, 'smoke.json')), session.stages.imagesVerified.sha256);
        }
        const templates = image => `${image}:{version},${image}:{latest}`;
        const baselines = {};
        for (const [kind, image] of Object.entries(images)) {
            const baseline = captureDockerPlan(image, prefix, templates(plan.images[kind]), plan.imageVersion);
            for (const row of baseline.tags) {
                const tag = row.tag.slice(row.tag.lastIndexOf(':') + 1);
                const previous = tagged[kind][tag];
                assert.equal(row.digest, previous.digest, `构建期间远端标签发生变化 ${row.tag}`);
                assert.equal(row.state, previous.state, `构建期间远端标签状态发生变化 ${row.tag}`);
            }
            baselines[kind] = path.join(gate, `${kind}-baseline.json`);
            writeJson(baselines[kind], baseline);
        }
        assert.deepEqual(await freezeInputs(configFile, profile.paths.apiSettings), candidate.inputs, '构建输入发生变化');
        const results = [];
        for (const tag of plan.tags) {
            for (const [kind, image] of Object.entries(images)) {
                const fullName = `${prefix}/${plan.images[kind]}:${tag}`;
                const receiptFile = path.join(gate, `${kind}-${tag}-published.json`);
                verifyMaster(inputs.commits['.']);
                const existing = session.stages[fullName];
                if (existing) {
                    assert.equal(fingerprint(receiptFile), existing.receiptSha256);
                    assert.equal(inspectDockerRemote(fullName).digest, existing.digest);
                } else {
                    const baseline = readJson(baselines[kind]);
                    const state = recheckDockerPlan(baseline, fullName);
                    if (state.digest !== image || !inspect(image).RepoDigests?.includes(`${prefix}/${plan.images[kind]}@${state.digest}`)) {
                        await run('docker', ['tag', image, fullName]);
                        await run('docker', ['push', fullName]);
                    }
                    // 远端摘要已核对，亦可接续 push 成功后写入会话前中断的回执。
                    const proof = fs.existsSync(receiptFile)
                        ? readJson(receiptFile) : writeDockerPublicationReceipt(baselines[kind], fullName, receiptFile);
                    assert.equal(proof.tag, fullName);
                    assert.equal(proof.localImageId, image);
                    assert.equal(proof.published, true);
                    assert.equal(inspectDockerRemote(fullName).digest, proof.digest);
                    save(fullName, { digest: proof.digest, receiptSha256: fingerprint(receiptFile) });
                }
                const digest = inspectDockerRemote(fullName).digest;
                assert.equal(digest, session.stages[fullName].digest);
                results.push({ tag: fullName, digest });
                console.log(`已回读 ${fullName} @ ${digest}`);
            }
        }
        for (const imageName of Object.values(plan.images)) {
            const pair = results.filter(row => row.tag.startsWith(`${prefix}/${imageName}:`));
            assert.equal(pair[0].digest, pair[1].digest);
        }
        writeJson(finalReceipt, { ...plan, sourceCommit: inputs.commits['.'],
            sourceRepositories: inputs.commits, priorWeb, results, smoke: readJson(path.join(gate, 'smoke.json')),
            elapsedSeconds: Math.round((Date.now() - Date.parse(session.startedAt)) / 1000),
            verifiedAt: new Date().toISOString() });
        completed = true;
        console.log(`观测云发布完成，用时 ${Math.round((Date.now() - started) / 1000)} 秒。`);
    } finally {
        process.off('SIGINT', onInterrupt);
        process.off('SIGTERM', onTerminate);
        const errors = [];
        if (control) try { await stopRuntime(control); } catch (error) { errors.push(error); }
        if (completed) {
            for (const kind of Object.keys(plan.images)) {
                const { tag, imageId } = session.stages[`${kind}Image`];
                try {
                    if (inspect(tag).Id === imageId) docker(['image', 'rm', '--no-prune', tag]);
                } catch (error) { errors.push(error); }
            }
        }
        if (scratch && (completed || !session.stages.build)) {
            try { cleanupReleaseScratch(scratch); } catch (error) { errors.push(error); }
        }
        for (const name of acquired.reverse()) {
            try { releaseReleaseLock(root, name, process.pid, token); } catch (error) { errors.push(error); }
        }
        if (errors.length) console.error('发布临时资源清理有待处理，请保留本次回执。', errors.map(error => error.message));
        if (!completed) console.error(`发布记录保存在 ${gate}`);
        if (errors.length && completed) throw new Error('镜像已回读，临时资源未完全清理');
    }
}

try {
    const { values } = parseArgs({ options: {
        plan: { type: 'boolean' }, output: { type: 'string' }, dockerfile: { type: 'string' }, 'reuse-web': { type: 'string' },
    } });
    const plan = readPlan();
    if (values.plan) console.log(JSON.stringify(plan, null, 2));
    else if (values.dockerfile) process.stdout.write(derivedDockerfile(values.dockerfile, plan.imageVersion, traceEnvironment));
    else await release(plan, path.resolve(values.output || path.join(root, '.tmp/guanceyun-release', plan.imageVersion)),
        values['reuse-web']);
} catch (error) {
    console.error(`观测云发布失败。${error.message}`);
    process.exitCode = error instanceof ReleaseInterrupted ? 130 : 1;
}
