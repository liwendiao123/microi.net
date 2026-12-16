import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { MicroiClient } from './microi-client.js';
import { prepareSourceEdit, requirePreparedSourceEdit, sourceEditManifestHash } from './microservice-edit.js';
import { readBackendSourceArchive } from './microservice-edit-remote.js';
import { buildLocalMicroServiceSourceManifest, createMcpServer } from './server.js';
const context = { apiBaseUrl: 'https://fixture.example', osClient: 'test-tenant', label: 'fixture' };
const target = { apiBase: context.apiBaseUrl, osClient: context.osClient, osClientType: '', osClientNetwork: '', kind: 'frontend' };
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const ok = (data) => ({ Code: 1, Msg: '', Data: data });
const backendZip = Buffer.from('UEsDBBQAAAAIAPhyfl0GHuE8CwAAAAkAAAAHAAAAbWFpbi5weSsoyswr0TDU5AIAUEsBAhQAFAAAAAgA+HJ+XQYe4TwLAAAACQAAAAcAAAAAAAAAAAAAAIABAAAAAG1haW4ucHlQSwUGAAAAAAEAAQA1AAAAMAAAAAAA', 'base64');
async function workspaces(testContext) {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'microi-edit-test-'));
    testContext.after(() => fs.rm(directory, { recursive: true }));
    return { directory, developerA: path.join(directory, 'developer-a'), developerB: path.join(directory, 'developer-b') };
}
async function connect(testContext, api, apiBaseUrl = context.apiBaseUrl) {
    const server = createMcpServer(api, { ...context, apiBaseUrl });
    const client = new Client({ name: 'source-edit-test', version: '1' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    testContext.after(async () => { await client.close(); await server.close(); });
    return async (name, args) => {
        const response = await client.callTool({ name, arguments: args });
        const items = response.content;
        const text = items[0]?.text ?? '';
        let payload;
        try {
            payload = JSON.parse(text);
        }
        catch {
            payload = { error: text };
        }
        return { response, payload };
    };
}
function frontendApi() {
    let source = new Map([
        ['page.vue', Buffer.from('headline\none\ntwo\nthree\nfour\nfive\nfooter\n')],
        ['asset.png', Buffer.from([0x00, 0x80, 0xff])],
    ]);
    let owner = '';
    const uploaded = new Map();
    const fields = () => [...source.entries()].map(([relativePath, bytes]) => ({
        relativePath, sha256: digest(bytes), size: bytes.length,
    }));
    const getApplicationContext = async () => ok({
        Application: { Id: 'demo-id', AppKey: 'demo', AppVersion: 'v1.0.0', CurrentVersion: 5, ApplicationType: 'MicroService' },
        Files: fields().map(file => ({ FilePath: file.relativePath, Size: file.size, ContentHash: file.sha256, StorageScope: 'Private' })),
        SourceManifestHash: sourceEditManifestHash(fields()),
        Capabilities: { SourceStreamPublish: true, SourceStreamProtocolVersion: 1, SourceEditPublishCas: true },
    });
    const counts = { downloads: 0, stage: 0 };
    const api = {
        getApplicationContext,
        async getApplicationFile(input) {
            counts.downloads++;
            const name = String(input.FilePath);
            return ok({ File: { FilePath: name, StorageScope: 'Private', FileByteBase64: source.get(name)?.toString('base64') } });
        },
        async trackMicroserviceEdit({ editId, action }) {
            if (action === 'End') {
                if (owner !== editId)
                    return false;
                owner = '';
                return true;
            }
            if (owner && owner !== editId)
                return true;
            owner = editId;
            return false;
        },
        async stageMicroServiceSourceFile(input) {
            counts.stage++;
            uploaded.set(input.RelativePath, await fs.readFile(input.FilePath));
            return ok({
                AppKey: input.AppIdOrKey, DeliveryBatchId: input.DeliveryBatchId, RelativePath: input.RelativePath,
                Sha256: input.ExpectedSha256, Size: input.ExpectedSize, SourceReadbackVerified: true,
            });
        },
        async finalizeMicroServiceSourceManifest(input) {
            assert.equal(input.ExpectedSourceManifestHash, sourceEditManifestHash(fields()));
            source = new Map(input.Manifest.map(file => [file.Path, uploaded.get(file.Path)]));
            return ok({ DeliveryBatchId: input.DeliveryBatchId, FileCount: source.size,
                TotalSize: input.Manifest.reduce((sum, file) => sum + file.Size, 0),
                SourceManifestHash: input.SourceManifestHash, SourceReadbackVerified: true });
        },
    };
    return { api, source: () => source, counts, sourceHash: () => sourceEditManifestHash(fields()) };
}
test('MCP 预演精确传递角色和菜单，不传确认不写，提交前拒绝错配的确认', async (context) => {
    const calls = [];
    const call = await connect(context, {
        async writeAuditLog() { return ok({}); },
        async executeEngine(key, args) {
            assert.equal(key, 'platform-sys-role');
            assert.equal(args?.Action, 'ModuleButtonPermissions');
            calls.push(args);
            return ok({ Result: ok({ RoleId: args.RoleId, SysMenuId: args.SysMenuId,
                    Applied: args.Apply, Plan: 'a'.repeat(64) }) });
        }
    });
    const params = { roleId: 'staff', menuId: 'orders', grant: ['order.close'] };
    const preview = (await call('microi_module_button_permissions', params)).payload;
    assert.equal(preview.dryRun, true);
    assert.deepEqual(calls[0].Grant, params.grant);
    assert.equal(calls[0].Apply, false);
    const invalid = await call('microi_module_button_permissions', { ...params, expectedPlan: preview.Plan, confirmExecution: 'other' });
    assert.equal(invalid.response.isError, true);
    assert.equal(calls.length, 1);
    const saved = await call('microi_module_button_permissions', { ...params, expectedPlan: preview.Plan, confirmExecution: 'staff' });
    assert.equal(saved.payload.Applied, true);
    assert.equal(calls[1].ExpectedPlan, preview.Plan);
    const denied = await call('microi_module_button_permissions', { ...params, confirmExecution: 'staff' });
    assert.equal(denied.response.isError, true);
    assert.equal(calls.length, 2);
});
test('A and B pull complete frontend source, and the newest hash alone cannot authorize stale source or runtime', async (testContext) => {
    const { developerA, developerB } = await workspaces(testContext);
    const fixture = frontendApi();
    const callA = await connect(testContext, fixture.api);
    const callB = await connect(testContext, fixture.api);
    const prepare = (call, directory) => call('microi_prepare_microservice_edit', { kind: 'frontend', appIdOrKey: 'demo', directory });
    const first = (await prepare(callA, developerA)).payload;
    const second = (await prepare(callB, developerB)).payload;
    assert.equal(first.readyToEdit, true);
    assert.equal(first.permissionReview.bindingDetected, false);
    assert.ok(first.permissionReview.nextSteps.some((step) => step.includes('ModuleEngine.Bind')));
    assert.equal(second.parallelEdit, true);
    assert.match(second.warning, /建议其中一方暂停/u);
    assert.equal(fixture.counts.downloads, 4);
    assert.deepEqual(await fs.readFile(path.join(developerB, 'asset.png')), Buffer.from([0x00, 0x80, 0xff]));
    const syncArguments = { microService: { MsKey: 'demo' }, confirmExecution: 'SYNC' };
    await fs.writeFile(path.join(developerA, 'page.vue'), 'A headline\none\ntwo\nthree\nfour\nfive\nfooter\n');
    const releaseA = await callA('microi_sync_microservice_source', {
        ...syncArguments, directory: developerA, editId: first.editId, expectedSourceManifestHash: first.sourceSha256,
    });
    assert.equal(releaseA.response.isError ?? false, false, JSON.stringify(releaseA.payload));
    assert.equal(releaseA.payload.permissionReview.bindingDetected, false);
    await fs.writeFile(path.join(developerB, 'page.vue'), 'headline\none\ntwo\nthree\nfour\nfive\nB footer\n');
    const stale = await callB('microi_sync_microservice_source', {
        ...syncArguments, directory: developerB, editId: second.editId, expectedSourceManifestHash: fixture.sourceHash(),
    });
    assert.equal(stale.response.isError, true);
    assert.match(stale.payload.error, /SOURCE_EDIT_BASELINE_CHANGED/u);
    const noReceipt = await callB('microi_sync_microservice_source', {
        ...syncArguments, directory: developerB, expectedSourceManifestHash: fixture.sourceHash(),
    });
    assert.equal(noReceipt.response.isError, true);
    assert.match(noReceipt.payload.error, /SOURCE_EDIT_RECEIPT_REQUIRED/u);
    assert.equal(fixture.counts.stage, 2);
    const dist = path.join(developerB, 'dist');
    await fs.mkdir(dist);
    await fs.writeFile(path.join(dist, 'index.html'), '<html>old build</html>');
    const staleBuild = await callB('microi_publish_application_directory_stream', {
        appIdOrKey: 'demo', versionNo: '2.0.0', directory: dist, sourceDirectory: developerB, buildOnly: true,
        editId: second.editId, sourceManifestHash: fixture.sourceHash(), expectedCurrentVersion: 5,
        expectedAppVersion: 'v1.0.0', confirmExecution: 'demo',
    });
    assert.equal(staleBuild.response.isError, true);
    assert.match(JSON.stringify(staleBuild.payload), /SOURCE_EDIT_BASELINE_CHANGED/u);
    const releaseB = await callB('microi_sync_microservice_source', {
        ...syncArguments, directory: developerB, editId: second.editId, expectedSourceManifestHash: second.sourceSha256,
    });
    assert.equal(releaseB.response.isError ?? false, false, JSON.stringify(releaseB.payload));
    assert.equal(await fs.readFile(path.join(developerB, 'page.vue'), 'utf8'), 'A headline\none\ntwo\nthree\nfour\nfive\nB footer\n');
    assert.match(fixture.source().get('page.vue').toString(), /A headline[\s\S]+B footer/u);
});
test('overlap retains both sides, verifies a reviewed resolution, and detects drift during download', async (testContext) => {
    const { developerA } = await workspaces(testContext);
    let remoteText = 'baseline\n';
    let generation = 1;
    let drift = false;
    const remoteFile = () => ({ relativePath: 'src.txt', size: Buffer.byteLength(remoteText), sha256: digest(remoteText) });
    const options = {
        directory: developerA, target,
        async readRemote() { return { appId: 'demo-id', version: String(generation), sha256: digest(remoteText), generation }; },
        async download(_remote, destination) {
            const file = remoteFile();
            await fs.writeFile(path.join(destination, file.relativePath), remoteText);
            if (drift)
                generation++;
            return [file];
        },
        async scanLocal(directory) { return (await buildLocalMicroServiceSourceManifest(directory, { allowEmpty: true })).files; },
    };
    const base = await prepareSourceEdit(options);
    await fs.writeFile(path.join(developerA, 'src.txt'), 'local\n');
    remoteText = 'remote\n';
    generation++;
    const conflict = await prepareSourceEdit(options);
    assert.equal(conflict.readyToEdit, false);
    assert.deepEqual(conflict.conflicts[0], {
        path: 'src.txt', baseSha256: digest('baseline\n'), localSha256: digest('local\n'), remoteSha256: digest('remote\n'),
    });
    assert.equal(await fs.readFile(path.join(conflict.incomingDirectory, 'src.txt'), 'utf8'), 'remote\n');
    assert.equal(await fs.readFile(path.join(developerA, 'src.txt'), 'utf8'), 'local\n');
    await assert.rejects(requirePreparedSourceEdit(options, base.editId), /SOURCE_EDIT_RECEIPT_REQUIRED/u);
    await fs.writeFile(path.join(developerA, 'src.txt'), 'local\nremote\n');
    await assert.rejects(prepareSourceEdit(options, { preparationId: conflict.preparationId, files: { 'src.txt': '0'.repeat(64) } }), /冲突解法/u);
    const resolved = await prepareSourceEdit(options, {
        preparationId: conflict.preparationId, files: { 'src.txt': digest('local\nremote\n') },
    });
    assert.equal(resolved.readyToEdit, true);
    drift = true;
    await assert.rejects(prepareSourceEdit(options), /SOURCE_EDIT_BASELINE_CHANGED/u);
    assert.equal(await fs.readFile(path.join(developerA, 'src.txt'), 'utf8'), 'local\nremote\n');
});
test('backend ZIP download is byte-verified and both deploy paths reject a fresh generation with an old edit receipt', async (testContext) => {
    const { directory, developerA } = await workspaces(testContext);
    const sourceArchivePath = path.join(directory, 'source.zip');
    await fs.writeFile(sourceArchivePath, backendZip);
    assert.deepEqual(await readBackendSourceArchive(sourceArchivePath), [
        { relativePath: 'main.py', size: 9, sha256: digest('print(1)\n') },
    ]);
    let generation = 7;
    let downloads = 0;
    let verifiedDeploys = 0;
    let corrupt = false;
    const sha = digest(backendZip);
    const http = createServer((request, response) => {
        const query = new URL(request.url, 'http://localhost').searchParams;
        assert.equal(query.get('appKey'), 'workload');
        assert.equal(query.get('expectedGeneration'), String(generation));
        assert.equal(query.get('expectedSourceSha256'), sha);
        assert.equal(request.headers.osclient, 'test-tenant');
        downloads++;
        response.setHeader('Content-Type', 'application/zip');
        response.end(corrupt ? Buffer.from('invalid zip bytes') : backendZip);
    });
    await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
    testContext.after(() => new Promise((resolve, reject) => http.close(error => error ? reject(error) : resolve())));
    const apiBaseUrl = `http://127.0.0.1:${http.address().port}`;
    const transport = new MicroiClient({ apiBaseUrl, osClient: context.osClient, token: 'fixture-token', username: '', password: '' });
    const publish = async () => { verifiedDeploys++; return ok({ deployed: true }); };
    const call = await connect(testContext, {
        async controlJavaWorkload() {
            return ok({ Configured: true, AppKey: 'workload', generation,
                active: { version: '1.0.0', sourceSha256: sha, sourceObject: 'tenant/private/source.zip' } });
        },
        downloadBackendWorkloadSource: transport.downloadBackendWorkloadSource.bind(transport),
        async trackMicroserviceEdit() { return false; },
        deployBackendImage: publish, publishJavaWorkload: publish,
    }, apiBaseUrl);
    const requestId = randomUUID();
    const argumentsForBoth = {
        appKey: 'workload', version: '2.0.0', sourceSession: `fup1-${'0'.repeat(40)}`, sourceBindingHash: sha,
        sourceSha256: sha, sourceDirectory: developerA, sourceArchivePath, requestId, confirmExecution: requestId,
    };
    const variants = [
        ['microi_deploy_backend_image', { imageId: `sha256:${sha}` }],
        ['microi_publish_java_workload', { artifactSha256: sha, localJarPath: path.join(directory, 'test.jar') }],
    ];
    const prepare = () => call('microi_prepare_microservice_edit', { kind: 'backend', appIdOrKey: 'workload', directory: developerA });
    corrupt = true;
    const broken = await prepare();
    assert.equal(broken.response.isError, true);
    assert.match(broken.payload.error, /SHA-256/u);
    await assert.rejects(fs.stat(path.join(developerA, 'main.py')), /ENOENT/u);
    corrupt = false;
    const prepared = (await prepare()).payload;
    assert.equal(prepared.readyToEdit, true, JSON.stringify(prepared));
    assert.equal(prepared.verifiedFileCount, 1);
    assert.equal(downloads, 2);
    for (const [tool, variant] of variants) {
        const success = await call(tool, { ...argumentsForBoth, ...variant, editId: prepared.editId, expectedGeneration: 7 });
        assert.equal(success.response.isError ?? false, false, JSON.stringify(success.payload));
    }
    generation++;
    for (const [tool, variant] of variants) {
        const outdated = await call(tool, { ...argumentsForBoth, ...variant, editId: prepared.editId, expectedGeneration: 8 });
        assert.equal(outdated.response.isError, true);
        assert.match(outdated.payload.error, /SOURCE_EDIT_BASELINE_CHANGED/u);
    }
    assert.equal(verifiedDeploys, 2);
});
//# sourceMappingURL=microservice-edit.test.js.map