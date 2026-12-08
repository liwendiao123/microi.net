import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { derivedDockerfile, directory, readPlan, releasePlan, runtimeDockerfile, runtimeRecipe } from './inputs.mjs';
import { webEntry } from './smoke.mjs';

const tracer = fs.readFileSync(path.join(directory, 'Dockerfile.tracer'), 'utf8');
const environment = fs.readFileSync(path.join(directory, 'Dockerfile.env'), 'utf8');

test('观测云只发布 API 和 Web 的统一版本与 latest', () => {
    const revision = { platformVersion: '9.5.2', imageRevision: 2 };
    assert.deepEqual(releasePlan('9.5.4', '9.5.4', revision), {
        platformVersion: '9.5.4', imageVersion: '9.5.4',
        images: { api: 'microi-api-guance', web: 'microi-web-guance' }, tags: ['v9.5.4', 'latest'],
    });
    assert.deepEqual(releasePlan('9.5.2', '9.5.2', revision).tags, ['v9.5.2-guance.2', 'latest']);
    assert.throws(() => releasePlan('9.5.4', '9.5.2', revision), /统一版本/);
    assert.equal(readPlan().tags.length, 2);
});

test('观测云在主线 API 配方的应用复制之前添加探针层', () => {
    const master = fs.readFileSync(runtimeRecipe, 'utf8').replace(/\r\n/g, '\n');
    assert.doesNotMatch(master, /CORECLR_PROFILER|DD_AGENT_HOST|install-tracer/);
    const customized = runtimeDockerfile(master, tracer, environment);
    assert.match(customized, /ARG MICROI_AGENT_HOST=datakit/);
    assert.match(customized, /DD_TRACE_AGENT_PORT=9529/);
    assert.equal(customized.replace(`${tracer.trimEnd()}\n\n${environment.trimEnd()}\n\n`, ''), master);
    assert.ok(customized.indexOf('COPY install-tracer.cjs') < customized.indexOf('COPY publish/ /app'));
    assert.throws(() => runtimeDockerfile('FROM base\nCOPY . /app', tracer, environment), /publish 层/);
});

test('离线配方从摘要固定的基础镜像加载同一探针配置', () => {
    const base = `registry.example/microi-api@sha256:${'a'.repeat(64)}`;
    const dockerfile = derivedDockerfile(base, '9.5.4', environment);
    assert.ok(dockerfile.startsWith(`FROM ${base}\nCOPY tracer/ /opt/datadog/\n`));
    assert.match(dockerfile, /ARG MICROI_GUANCE_IMAGE_VERSION=9\.5\.4/);
    assert.throws(() => derivedDockerfile('registry.example/microi-api:latest', '9.5.4', environment), /摘要/);
});

test('Web 冒烟检查本地入口脚本', () => {
    assert.equal(webEntry('<script type="module" crossorigin src="/static/js/index-123.js"></script>'), '/static/js/index-123.js');
    assert.equal(webEntry('<script src="./assets/index-123.js" type="module"></script>'), '/assets/index-123.js');
    assert.throws(() => webEntry('<script type="module" src="//other.example/assets/index.js"></script>'), /本地入口/);
});

test('API Docker 上下文排除冒烟日志及本机配置', () => {
    const rules = fs.readFileSync(path.join(directory, 'api.dockerignore'), 'utf8').split(/\r?\n/);
    const publishRule = rules.indexOf('!publish/**');
    assert.ok(publishRule >= 0);
    for (const entry of ['publish/logs/', 'publish/**/*.pdb', 'publish/appsettings.*.json', 'publish/.microi-local']) {
        assert.ok(rules.indexOf(entry) > publishRule, entry);
    }
});
