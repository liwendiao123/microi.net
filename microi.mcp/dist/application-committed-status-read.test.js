import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { buildLocalApplicationAssetManifest, resolveApplicationAssetStreamV3Contract, runApplicationDirectoryStreamPublish, validateApplicationAssetV3FinalizeEvidence, } from './server.js';
// 独占单HTML夹具，只验证真实MCP完整函数与校验器；不引用客户工程、凭据、历史回执或网络。
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'microi-committed-read-'));
fs.writeFileSync(path.join(directory, 'index.html'), '<!doctype html><html><body>committed status fixture</body></html>');
after(() => {
    assert.equal(fs.lstatSync(directory).isSymbolicLink(), false);
    assert.deepEqual(fs.readdirSync(directory), ['index.html']);
    fs.unlinkSync(path.join(directory, 'index.html'));
    fs.rmdirSync(directory);
    assert.equal(fs.existsSync(directory), false);
});
const manifest = await buildLocalApplicationAssetManifest(directory);
const requestFingerprint = 'b'.repeat(64), routeSnapshotJson = '[]';
const input = {
    appIdOrKey: 'fixture-committed-app', versionNo: 'v1.0.1', directory,
    publishMode: 'stage', protocolVersion: 3, verificationOnly: true,
    expectedGateEpoch: '2', expectedCurrentVersion: 8, expectedAppVersion: 'v1.0.0',
    expectedPublishFence: '4', expectedPublishRowVersion: '7', expectedVersionRowVersion: null,
    expectedActivePublishVersionId: null, expectedCommittedPublishVersionId: null,
    requestId: 'fixture-committed-status-read', requestFingerprint,
    deliveryBatchId: 'fixture-committed-delivery', sourceManifestHash: 'c'.repeat(64),
    runtimeManifestHash: manifest.manifestHash, routes: [], routeSnapshotJson,
    routeSnapshotHash: crypto.createHash('sha256').update(routeSnapshotJson).digest('hex'),
    changeSummary: '已提交版本只读回归', confirmExecution: 'fixture-committed-app',
};
function evidence(state) {
    const prefix = `microi/application-assets/v3/tenants/fixture/kinds/runtime/apps/fixture-committed-app/releases/v1.0.1/requests/${requestFingerprint}`;
    return {
        ProtocolVersion: 3, PublishMode: 'stage', GateEpoch: '2', V3Only: true,
        AllowedModes: ['stage', 'finalize'], AppId: 'fixture-app-record', AppKey: input.appIdOrKey,
        VersionId: 'fixture-native-version', VersionNo: input.versionNo,
        RequestId: input.requestId, RequestFingerprint: requestFingerprint, DeliveryBatchId: input.deliveryBatchId,
        RuntimeManifestHash: input.runtimeManifestHash, SourceManifestHash: input.sourceManifestHash,
        RouteSnapshotJson: input.routeSnapshotJson, RouteSnapshotHash: input.routeSnapshotHash,
        PublishFence: '5', PublishRowVersion: '8', FencingToken: '5', RowVersion: '9', VersionRowVersion: '9',
        PublishState: state, PhaseState: 'ReleaseVerified', PointerState: 'Committed',
        Pending: false, Completed: false, Idempotent: true,
        ProjectionPending: ['ProjectionPending', 'RepairRequired'].includes(state),
        ReleasePrefix: prefix, ReleaseEntryPath: `${prefix}/assets/index.html`,
        StableResolverPath: '/micro-app/v3/tenants/fixture/kinds/runtime/apps/fixture-committed-app/assets/index.html',
    };
}
const expected = {
    ...resolveApplicationAssetStreamV3Contract(input, manifest.manifestHash),
    appIdOrKey: input.appIdOrKey, versionNo: input.versionNo, publishMode: 'stage',
    verificationOnly: true, entryPath: 'index.html', encodedEntryPath: 'index.html',
    assetCount: 1, totalSize: manifest.totalSize,
};
test('provider rejection remains a rejection; no committed fields are synthesized', () => {
    assert.throws(() => validateApplicationAssetV3FinalizeEvidence({ Code: 0, Data: null, Msg: 'denied' }, expected));
});
for (const state of ['PointerCommitted', 'ProjectionPending', 'RepairRequired', 'Completed']) {
    test(`actual whole directory publisher reads ${state}: zero uploads, zero finalize`, async () => {
        let calls = 0;
        const client = {
            getStatus: async () => ({ Code: 1, Data: { ApplicationAssetStreamGateReady: true, ApplicationCdnProjectionSupported: true } }),
            uploadApplicationAssetResumable: async () => { throw new Error('UploadsForbidden'); },
            uploadApplicationAssetStream: async () => { throw new Error('UploadsForbidden'); },
            finalizeApplicationStreamPublish: async (body) => {
                calls++;
                assert.equal(body.PublishMode, 'stage');
                assert.equal(body.RequestId, input.requestId);
                assert.equal(body.RequestFingerprint, requestFingerprint);
                assert.equal(body.Assets.length, 1);
                return { Code: 1, Data: evidence(state), Msg: '' };
            },
        };
        const raw = await runApplicationDirectoryStreamPublish(client, input);
        assert.notEqual(raw.isError, true, JSON.stringify(raw));
        const block = raw.content[0];
        assert(block && block.type === 'text');
        const observed = JSON.parse(block.text);
        assert.equal(observed.PublishState, state);
        assert.equal(observed.uploadedCount, 0);
        assert.equal(observed.stagedCount, 0);
        assert.equal(observed.VersionRowVersion, '9');
        assert.equal(observed.PointerState, 'Committed');
        assert.equal(calls, 1);
    });
}
const patches = {
    pointer: { PointerState: 'Uncommitted' }, pending: { Pending: true }, completed: { Completed: true },
    idempotency: { Idempotent: false }, projectionFlag: { ProjectionPending: false },
    fence: { PublishFence: '0' }, fenceBinding: { FencingToken: '2' }, row: { PublishRowVersion: '2' },
    versionRow: { VersionRowVersion: '0' }, rowBinding: { RowVersion: '8' },
    request: { RequestId: 'foreign' }, fingerprint: { RequestFingerprint: 'f'.repeat(64) },
    manifest: { RuntimeManifestHash: 'f'.repeat(64) }, route: { RouteSnapshotJson: '[{}]' },
    resolver: { StableResolverPath: '/micro-app/latest/index.html' },
};
for (const [name, patch] of Object.entries(patches)) {
    test(`strict committed status rejects ${name}`, () => {
        assert.throws(() => validateApplicationAssetV3FinalizeEvidence({ Code: 1, Data: { ...evidence('ProjectionPending'), ...patch }, Msg: '' }, expected));
    });
}
test('ordinary stage cannot accept a committed pointer', () => {
    assert.throws(() => validateApplicationAssetV3FinalizeEvidence({ Code: 1, Data: evidence('Completed'), Msg: '' }, { ...expected, verificationOnly: false }));
});
test('string flag cannot grant trusted verificationOnly semantics', () => {
    assert.throws(() => validateApplicationAssetV3FinalizeEvidence({ Code: 1, Data: evidence('Completed'), Msg: '' }, { ...expected, verificationOnly: 'true' }));
});
test('failure and unknown states stay rejected', () => {
    for (const state of ['Failed', 'Preparing', 'Ready', 'Queued', '']) {
        assert.throws(() => validateApplicationAssetV3FinalizeEvidence({ Code: 1, Data: evidence(state), Msg: '' }, expected));
    }
});
//# sourceMappingURL=application-committed-status-read.test.js.map