import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { cleanupReleaseScratch, createReleaseScratch } from '../Microi.Server/tools/release-scratch.mjs';
import { injectSmokeConfig, restoreSmokeConfig, verifyPublishedConfig } from '../Microi.Server/tools/release-smoke-config.mjs';
import { client, directory, fingerprint, publicTemplate, root } from './inputs.mjs';

async function checkPort(port) {
    const server = net.createServer();
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', resolve);
    });
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}

export async function smokeApi({ publish, smokeFile, smokePort, osClient, scratch, environment, run }) {
    const output = path.join(scratch, 'api-smoke.json');
    const state = path.join(scratch, 'smoke-config.json');
    await checkPort(smokePort);
    const baseUrl = `http://127.0.0.1:${smokePort}`;
    const descriptor = fs.openSync(path.join(path.dirname(scratch), `api-runtime-${randomUUID().slice(0, 8)}.log`), 'wx');
    let processHandle;
    let finished;
    try {
        injectSmokeConfig(publish, publicTemplate, smokeFile, state);
        const clean = Object.fromEntries(Object.entries(environment).filter(([key]) =>
            !/^(?:OsClient|ASPNETCORE_|DOTNET_|COMPlus_|DD_|CORECLR_|MICROI_PLATFORM_LOCAL)/i.test(key)));
        processHandle = spawn('dotnet', ['Microi.net.Api.dll', `--urls=${baseUrl}`], {
            cwd: publish, env: { ...clean, ASPNETCORE_ENVIRONMENT: 'Production', DOTNET_ENVIRONMENT: 'Production' },
            stdio: ['ignore', descriptor, descriptor], windowsHide: true,
        });
        finished = new Promise(resolve => {
            processHandle.once('error', error => resolve({ error }));
            processHandle.once('exit', code => resolve({ code }));
        });
        const deadline = Date.now() + 90000;
        let live = false;
        while (Date.now() < deadline) {
            const status = await Promise.race([finished, delay(400).then(() => null)]);
            if (status) throw new Error('API 冒烟进程提前退出，见发布目录 api-runtime 日志');
            try {
                const response = await fetch(`${baseUrl}/api/Diagnostics/liveness`, { signal: AbortSignal.timeout(1500) });
                live = response.ok;
                await response.body?.cancel();
            } catch {
                // ASP.NET Core 尚未监听，继续等待本次受管进程。
            }
            if (live) break;
        }
        if (!live) throw new Error('API 存活检查超时，见发布目录 api-runtime 日志');
        await run(process.execPath, [
            path.join(root, 'Microi.Server/tools/release-smoke.mjs'), baseUrl, osClient, output, publish,
        ], { env: environment });
        return JSON.parse(fs.readFileSync(output, 'utf8'));
    } finally {
        try {
            if (processHandle && processHandle.exitCode === null && processHandle.signalCode === null) {
                processHandle.kill();
                await Promise.race([finished, delay(4000, undefined, { ref: false })]);
                if (processHandle.exitCode === null && processHandle.signalCode === null) {
                    processHandle.kill('SIGKILL');
                    assert.ok(await Promise.race([finished, delay(3000, undefined, { ref: false })]), 'API 冒烟进程尚未退出');
                }
            }
        } finally {
            fs.closeSync(descriptor);
            if (fs.existsSync(state)) restoreSmokeConfig(publish, state);
            verifyPublishedConfig(publish, publicTemplate);
        }
    }
}

export function webEntry(html) {
    for (const [tag] of html.matchAll(/<script\b[^>]*>/gi)) {
        if (!/\s+type\s*=\s*["']module["']/i.test(tag)) continue;
        const source = tag.match(/\s+src\s*=\s*["']([^"']+)["']/i)?.[1];
        if (!source) continue;
        const entry = source.startsWith('/') ? source : `/${source.replace(/^\.\//, '')}`;
        if (/^\/(?:static\/js|assets)\/[A-Za-z0-9._-]+\.js$/.test(entry)) return entry;
    }
    throw new Error('Web 首页缺少本地入口模块');
}

export async function smokeWeb(dist) {
    const { preview } = await import(pathToFileURL(path.join(client, 'node_modules/vite/dist/node/index.js')));
    const server = await preview({
        root: client, configFile: false, logLevel: 'error', build: { outDir: dist },
        preview: { host: '127.0.0.1', port: 0, strictPort: true },
    });
    try {
        const base = `http://127.0.0.1:${server.httpServer.address().port}`;
        const home = await fetch(base, { signal: AbortSignal.timeout(10000) });
        const html = Buffer.from(await home.arrayBuffer());
        assert.equal(home.status, 200, 'Web 首页状态异常');
        assert.match(home.headers.get('content-type') ?? '', /text\/html/);
        assert.deepEqual(html, fs.readFileSync(path.join(dist, 'index.html')));
        const entry = webEntry(html.toString('utf8'));
        const script = await fetch(`${base}${entry}`, { signal: AbortSignal.timeout(10000) });
        assert.equal(script.status, 200, 'Web 入口脚本状态异常');
        assert.match(script.headers.get('content-type') ?? '', /javascript/);
        assert.deepEqual(Buffer.from(await script.arrayBuffer()), fs.readFileSync(path.join(dist, entry.slice(1))));
        return { passed: true, entry, indexSha256: fingerprint(path.join(dist, 'index.html')),
            entrySha256: fingerprint(path.join(dist, entry.slice(1))) };
    } finally {
        await server.close();
    }
}

export async function smokeTrace(image, imageVersion, gate, run) {
    const [details] = JSON.parse(execFileSync('docker', ['image', 'inspect', image], {
        encoding: 'utf8', timeout: 30000, windowsHide: true,
    }));
    assert.equal(details.Id, image);
    assert.equal(`${details.Os}/${details.Architecture}`, 'linux/amd64');
    for (const setting of ['CORECLR_ENABLE_PROFILING=1', 'DD_AGENT_HOST=datakit',
        'DD_TRACE_AGENT_PORT=9529', `DD_VERSION=${imageVersion}`]) {
        assert.ok(details.Config.Env.includes(setting), `观测云镜像缺少 ${setting}`);
    }
    const scratch = createReleaseScratch(gate);
    const scope = `guance-smoke-${randomUUID().slice(0, 12)}`;
    const network = `${scope}-net`;
    const probe = `${scope}-api`;
    const receiver = `${scope}-receiver`;
    const options = ['--network', network, '--pull', 'never', '--memory', '384m', '--cpus', '1',
        '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
        '--mount', `type=bind,source=${scratch},target=/probe,readonly`];
    const docker = args => execFileSync('docker', args, { encoding: 'utf8', timeout: 45000, windowsHide: true });
    const reports = [];
    let networkCreated = false;
    try {
        for (const name of ['GuanceTraceSmoke.csproj', 'Program.cs', 'receive-traces.cjs']) {
            fs.copyFileSync(path.join(directory, 'fixtures', name), path.join(scratch, name));
        }
        await run('dotnet', ['publish', path.join(scratch, 'GuanceTraceSmoke.csproj'), '-c', 'Release',
            '--no-self-contained', '-o', path.join(scratch, 'out'), '-m:1', '--nologo', '-v:q'], { cwd: scratch });
        docker(['network', 'create', '--internal', network]);
        networkCreated = true;
        // 使用最终 API 镜像运行探测应用，验证隔离网络中的 DNS 和显式 URL 两条链路。
        for (const [mode, alias, overrides] of [
            ['default', 'datakit', []],
            ['explicit-url', 'guance-collector', ['--env', 'DD_AGENT_HOST=127.0.0.1',
                '--env', 'DD_TRACE_AGENT_URL=http://guance-collector:9529']],
        ]) {
            docker(['run', '-d', '--rm', '--name', probe, '--network-alias', 'guance-api',
                ...options, ...overrides, '--env', 'DD_INSTRUMENTATION_TELEMETRY_ENABLED=false',
                '--env', 'DD_REMOTE_CONFIGURATION_ENABLED=false', '--entrypoint', 'dotnet', image,
                '/probe/out/GuanceTraceSmoke.dll', '--urls=http://0.0.0.0:18080']);
            try {
                const reply = JSON.parse(docker(['run', '--rm', '--name', receiver, '--network-alias', alias, ...options,
                    '--entrypoint', 'node', image, '/probe/receive-traces.cjs']).trim());
                assert.ok(['/v0.3/traces', '/v0.4/traces'].includes(reply.endpoint) && reply.traces > 0);
                reports.push({ mode, ...reply });
            } finally {
                docker(['stop', '--time', '2', probe]);
            }
        }
        return { image, reports };
    } finally {
        try {
            if (networkCreated) {
                const names = docker(['ps', '-a', '--filter', `network=${network}`, '--format', '{{.Names}}']).split(/\r?\n/);
                for (const name of [probe, receiver]) {
                    if (names.includes(name)) docker(['rm', '-f', name]);
                }
                docker(['network', 'rm', network]);
            }
        } finally {
            cleanupReleaseScratch(scratch);
        }
    }
}
