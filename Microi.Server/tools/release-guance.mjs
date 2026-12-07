import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const observabilityRef = 'refs/heads/feature/master-guance-tracer';
const repository = 'https://gitee.com/ITdos/microi.net.git';
const apiRepository = 'microi-api-guance';
const webRepository = 'microi-web-guance';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const webEntryPattern = /^\/(?:static\/js|assets)\/[A-Za-z0-9._-]+\.js$/;

export async function guanceReleasePlan(root) {
    const properties = await fs.readFile(path.join(root, 'Microi.Server/Directory.Build.props'), 'utf8');
    const versions = [...properties.matchAll(/<MicroiNetVersion>(\d+\.\d+\.\d+)<\/MicroiNetVersion>/g)];
    const client = JSON.parse(await fs.readFile(path.join(root, 'Microi.Client/package.json'), 'utf8'));
    if (versions.length !== 1 || client.version !== versions[0][1]) {
        throw new Error('观测云 API 与 Web 必须使用合并源码中同一个吾码版本。');
    }
    return {
        version: client.version,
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

function verifyGuanceApiImage(image) {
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
    ];
    if (details?.Id !== image || details.Os !== 'linux' || details.Architecture !== 'amd64'
        || !profiler.every(setting => details.Config?.Env?.includes(setting))) {
        throw new Error('观测云 API 镜像中的 Tracer 或运行时架构不符合分支配置。');
    }
    console.log('观测云 API 镜像的 .NET Tracer 启动配置已核对。');
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
    const [operation, output] = process.argv.slice(2);
    const root = process.cwd();
    if (operation === 'upstream') verifyGuanceUpstream(root);
    else if (operation === 'smoke-web' && output) await smokeWeb(root, output);
    else if (operation === 'inspect-api' && /^sha256:[a-f0-9]{64}$/.test(output || '')) verifyGuanceApiImage(output);
    else if (operation === 'plan' || operation === 'plans') {
        const plan = await guanceReleasePlan(root);
        if (operation === 'plan') console.log(JSON.stringify(plan));
        else console.log(`${plan.api}\n${plan.web}`);
    } else throw new Error('无效的观测云发布操作。');
}
