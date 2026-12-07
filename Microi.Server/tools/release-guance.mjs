import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { cleanupReleaseScratch, createReleaseScratch } from './release-scratch.mjs';

const observabilityRef = 'refs/heads/feature/master-guance-tracer';
const repository = 'https://gitee.com/ITdos/microi.net.git';
const apiRepository = 'microi-api-guance';
const webRepository = 'microi-web-guance';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const webEntryPattern = /^\/(?:static\/js|assets)\/[A-Za-z0-9._-]+\.js$/;
const imageIdPattern = /^sha256:[a-f0-9]{64}$/;

export async function guanceReleasePlan(root) {
    const properties = await fs.readFile(path.join(root, 'Microi.Server/Directory.Build.props'), 'utf8');
    const versions = [...properties.matchAll(/<MicroiNetVersion>(\d+\.\d+\.\d+)<\/MicroiNetVersion>/g)];
    const client = JSON.parse(await fs.readFile(path.join(root, 'Microi.Client/package.json'), 'utf8'));
    if (versions.length !== 1 || client.version !== versions[0][1]) {
        throw new Error('观测云 API 与 Web 必须使用合并源码中同一个吾码版本。');
    }
    const rawRevision = await fs.readFile(path.join(root, 'Microi.Server/Microi.net.Api/guance-image-release.json'), 'utf8')
        .catch(error => {
            if (error.code !== 'ENOENT') throw error;
            return '';
        });
    const revision = rawRevision ? JSON.parse(rawRevision) : null;
    if (rawRevision && (!revision || !/^\d+\.\d+\.\d+$/.test(revision.platformVersion)
        || !Number.isSafeInteger(revision.imageRevision) || revision.imageRevision < 1)) {
        throw new Error('观测云同版本镜像修订号无效。');
    }
    // 修订号仅适用于当前合并的平台版本，下一次合入新平台版本自动恢复常规标签。
    const imageVersion = revision?.platformVersion === client.version
        ? `${client.version}-guance.${revision.imageRevision}` : client.version;
    return {
        version: client.version,
        imageVersion,
        api: `观测云 API|api|${apiRepository}|${apiRepository}:{version},${apiRepository}:{latest}`,
        web: `观测云 Web|client|${webRepository}|${webRepository}:{version},${webRepository}:{latest}`,
    };
}

export function verifyGuanceUpstream(root) {
    const git = args => execFileSync('git', args, {
        cwd: root, encoding: 'utf8', windowsHide: true, timeout: 15000,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never' },
    }).trim();
    const head = git(['rev-parse', '--verify', 'HEAD^{commit}']);
    const remote = git(['ls-remote', '--exit-code', '--heads', repository, observabilityRef]);
    if (remote !== `${head}\t${observabilityRef}`) {
        throw new Error('观测云发布候选必须与 Gitee 观测云分支的当前提交一致。');
    }
    if (git(['status', '--porcelain', '--untracked-files=normal'])) {
        throw new Error('观测云发布工作树存在未提交源码。');
    }
}

export function verifyGuanceWebSmoke(smoke, files) {
    if (smoke?.schema !== 1 || smoke.passed !== true || smoke.indexSha256 !== files['dist/index.html']
        || !webEntryPattern.test(smoke.entry || '')
        || smoke.entrySha256 !== files[`dist${smoke.entry}`]
        || !/^[a-f0-9]{64}$/.test(smoke.entrySha256 || '')
        || !/^[a-f0-9]{64}$/.test(smoke.indexSha256 || '')) {
        throw new Error('观测云 Web 首页或入口脚本缺少与构建产物一致的 HTTP 冒烟证据。');
    }
}

export function guanceWebEntry(html) {
    for (const [scriptTag] of html.matchAll(/<script\b[^>]*>/gi)) {
        if (!/\s+type\s*=\s*["']module["']/i.test(scriptTag)) continue;
        const source = scriptTag.match(/\s+src\s*=\s*["']([^"']+)["']/i)?.[1];
        if (!source) continue;
        const entry = source.startsWith('/') ? source : `/${source.replace(/^\.\//, '')}`;
        if (webEntryPattern.test(entry)) return entry;
    }
    return '';
}

async function smokeWeb(root, output) {
    const client = path.join(root, 'Microi.Client');
    const dist = path.join(client, 'bin/Release/dist');
    const { preview } = await import(pathToFileURL(path.join(client, 'node_modules/vite/dist/node/index.js')));
    const previewServer = await preview({
        root: client, configFile: false, logLevel: 'error', build: { outDir: dist },
        preview: { host: '127.0.0.1', port: 0, strictPort: true },
    });
    let smoke;
    try {
        const address = previewServer.httpServer.address();
        const base = `http://127.0.0.1:${address.port}`;
        const index = await fetch(base, { signal: AbortSignal.timeout(10000) });
        const htmlBytes = Buffer.from(await index.arrayBuffer());
        const html = htmlBytes.toString('utf8');
        const entry = guanceWebEntry(html);
        if (index.status !== 200 || !index.headers.get('content-type')?.includes('text/html') || !entry) {
            throw new Error('观测云 Web 首页 HTTP 冒烟失败。');
        }
        const script = await fetch(`${base}${entry}`, { signal: AbortSignal.timeout(10000) });
        if (script.status !== 200 || !script.headers.get('content-type')?.includes('javascript')) {
            throw new Error('观测云 Web 入口脚本 HTTP 冒烟失败。');
        }
        smoke = {
            schema: 1, passed: true, checkedAt: new Date().toISOString(), entry,
            indexSha256: hash(htmlBytes), entrySha256: hash(Buffer.from(await script.arrayBuffer())),
        };
        verifyGuanceWebSmoke(smoke, {
            'dist/index.html': hash(await fs.readFile(path.join(dist, 'index.html'))),
            [`dist${entry}`]: hash(await fs.readFile(path.join(dist, entry.slice(1)))),
        });
    } finally {
        await previewServer.close();
    }
    await fs.writeFile(output, JSON.stringify(smoke) + '\n');
    console.log('观测云 Web 首页与入口脚本 HTTP 200，实际响应与构建文件一致。');
}

export function verifyGuanceApiImage(image, imageVersion) {
    const [details] = JSON.parse(execFileSync('docker', ['image', 'inspect', image], {
        encoding: 'utf8', windowsHide: true, timeout: 30000,
    }));
    const profiler = [
        'CORECLR_ENABLE_PROFILING=1',
        'CORECLR_PROFILER={846F5F1C-F9AE-4B07-969E-05C26BC060D8}',
        'CORECLR_PROFILER_PATH_64=/opt/datadog/linux-x64/Datadog.Trace.ClrProfiler.Native.so',
        'CORECLR_PROFILER_PATH_32=',
        'DD_DOTNET_TRACER_HOME=/opt/datadog',
        'DOTNET_EnableDiagnostics=1',
        'DOTNET_EnableDiagnostics_Profiler=1',
        'DD_TRACE_AGENT_PORT=9529',
        'DD_AGENT_HOST=datakit',
        `DD_VERSION=${imageVersion}`,
    ];
    if (details?.Id !== image || details.Os !== 'linux' || details.Architecture !== 'amd64'
        || !profiler.every(setting => details.Config?.Env?.includes(setting))) {
        throw new Error('观测云 API 镜像中的 Tracer 或运行时架构不符合分支配置。');
    }
    console.log('观测云 API 镜像的 .NET Tracer 启动配置已核对。');
}

async function smokeApiTrace(root, image, output) {
    const fixture = path.join(root, 'Microi.Server/tools/fixtures/guance-trace-smoke');
    const scratch = createReleaseScratch(path.dirname(output));
    const scope = `guance-smoke-${randomUUID().slice(0, 12)}`;
    const network = `${scope}-net`;
    const probe = `${scope}-api`;
    const receiver = `${scope}-receiver`;
    const options = ['--network', network, '--pull', 'never', '--memory', '384m',
        '--cpus', '1', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
        '--mount', `type=bind,source=${scratch},target=/probe,readonly`];
    const runDocker = args => execFileSync('docker', args, { encoding: 'utf8', windowsHide: true, timeout: 45000 });
    const reports = [];
    let created = false;
    try {
        for (const file of ['GuanceTraceSmoke.csproj', 'Program.cs', 'receive-traces.cjs']) {
            await fs.copyFile(path.join(fixture, file), path.join(scratch, file));
        }
        execFileSync('dotnet', ['publish', path.join(scratch, 'GuanceTraceSmoke.csproj'), '-c', 'Release',
            '--no-self-contained', '-o', path.join(scratch, 'out'), '-m:1', '--nologo', '-v:q'],
        { cwd: scratch, stdio: 'inherit', windowsHide: true, timeout: 60000 });
        runDocker(['network', 'create', '--internal', network]);
        created = true;
        // 只运行探测程序和本地接收端。模拟常规 DataKit DNS 及显式 URL 覆盖，均使用真实 Tracer 发包。
        for (const [mode, alias, overrides] of [
            ['default', 'datakit', []],
            ['explicit-url', 'guance-collector', ['--env', 'DD_AGENT_HOST=127.0.0.1',
                '--env', 'DD_TRACE_AGENT_URL=http://guance-collector:9529']],
        ]) {
            runDocker(['run', '-d', '--rm', '--name', probe, '--network-alias', 'guance-api',
                ...options, ...overrides, '--env', 'DD_INSTRUMENTATION_TELEMETRY_ENABLED=false',
                '--env', 'DD_REMOTE_CONFIGURATION_ENABLED=false', '--entrypoint', 'dotnet', image,
                '/probe/out/GuanceTraceSmoke.dll', '--urls=http://0.0.0.0:18080']);
            try {
                const reply = runDocker(['run', '--rm', '--name', receiver, '--network-alias', alias, ...options,
                    '--entrypoint', 'node', image, '/probe/receive-traces.cjs']);
                const evidence = JSON.parse(reply.trim());
                if (!['/v0.3/traces', '/v0.4/traces'].includes(evidence.endpoint) || evidence.traces < 1) {
                    throw new Error('观测云接收端未返回有效链路回执。');
                }
                reports.push({ mode, ...evidence });
            } finally {
                runDocker(['stop', '--time', '2', probe]);
            }
        }
    } finally {
        try {
            if (created) {
                const running = runDocker(['ps', '-a', '--filter', `network=${network}`, '--format', '{{.Names}}'])
                    .trim().split(/\r?\n/);
                for (const container of [receiver, probe]) {
                    if (running.includes(container)) runDocker(['rm', '-f', container]);
                }
                runDocker(['network', 'rm', network]);
            }
        } finally {
            cleanupReleaseScratch(scratch);
        }
    }
    await fs.writeFile(output, `${JSON.stringify({ image, checkedAt: new Date().toISOString(), reports }, null, 2)}\n`);
    console.log(`观测云 API .NET 11 链路冒烟通过。${reports.map(entry => `${entry.mode} ${entry.traces} 条`).join('，')}`);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
    const [operation, output, additional] = process.argv.slice(2);
    const root = process.cwd();
    if (operation === 'upstream') verifyGuanceUpstream(root);
    else if (operation === 'smoke-web' && output) await smokeWeb(root, output);
    else if (operation === 'inspect-api' && imageIdPattern.test(output || '') && additional) verifyGuanceApiImage(output, additional);
    else if (operation === 'smoke-api-trace' && imageIdPattern.test(output || '') && additional) await smokeApiTrace(root, output, additional);
    else if (operation === 'plan' || operation === 'plans' || operation === 'image-version') {
        const plan = await guanceReleasePlan(root);
        if (operation === 'plan') console.log(JSON.stringify(plan));
        else if (operation === 'image-version') console.log(plan.imageVersion);
        else console.log(`${plan.api}\n${plan.web}`);
    } else throw new Error('无效的观测云发布操作。');
}
