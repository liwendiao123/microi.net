import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const source = fs.readFileSync(new URL('./platform-local-media-limits.js', import.meta.url), 'utf8');
const run = new Function('V8', source);
const invoke = input => {
  let request;
  const result = run({ Param: input, Method: { RunPlatformApiRuntime(value) { request = value; return { Code: 1 }; } } });
  return { result, request };
};

test('read remains read only and fixed runtime is used', () => {
  const { result, request } = invoke({ Action: 'Inspect', ApiEngineKey: 'platform-local-media-limits', OsClient: 'nz' });
  assert.equal(result.Code, 1);
  assert.deepEqual(request, { RuntimeKey: 'LocalMediaLimits', Action: 'Inspect', Param: {} });
});
test('HTTP host metadata is discarded without changing the action or trusting its content', () => {
  const { result, request } = invoke({ Action: 'Inspect', _DeviceId: 'MCP:desktop',
    _HttpMethod: 'POST', _RequestPath: '/apiengine/platform-local-media-limits',
    _RequestScheme: 'https', _RequestHost: 'example.test', _RequestPathBase: '',
    _RequestApiEngineKey: 'ignored-body-key', _RouteValues: { Action: 'Save' },
    _RawBody: '{"Action":"Save","ImageConcurrency":2}', _ContentType: 'application/json' });
  assert.equal(result.Code, 1);
  assert.deepEqual(request, { RuntimeKey: 'LocalMediaLimits', Action: 'Inspect', Param: {} });
});
test('legacy global debug placeholder accepts only bounded scalar values and is never forwarded', () => {
  for (const value of [undefined, null, false, true, 0, -2.5, '', 'a'.repeat(200)]) {
    const { result, request } = invoke({ Action: 'Inspect', TestParam1: value });
    assert.equal(result.Code, 1, String(value));
    assert.deepEqual(request.Param, {});
  }
});
test('invalid raw debug values are rejected before cloning can erase or normalize them', () => {
  for (const value of [{}, [], 'a'.repeat(201), NaN, Infinity, -Infinity, () => {}, Symbol('x'), 1n]) {
    const { result, request } = invoke({ Action: 'Inspect', TestParam1: value });
    assert.equal(result.Code, 0, typeof value);
    assert.equal(request, undefined);
  }
});
test('save forwards only explicit narrow fields and keeps CAS', () => {
  const input = { Action: 'Save', ExpectedRevision: 'a'.repeat(64), ConfirmExecution: 'SAVE_LOCAL_MEDIA:nz:revision',
    ImageConcurrency: 1, VideoConcurrency: 2 };
  const { request } = invoke(input);
  assert.deepEqual(request.Param, Object.fromEntries(Object.entries(input).filter(([key]) => key !== 'Action')));
  assert.equal(request.RuntimeKey, 'LocalMediaLimits');
});
test('forged identity whole config unknown fields and readonly mutations are rejected', () => {
  for (const field of ['CurrentUser', '_CurrentUser', 'Tenant', 'Configuration', 'Pool', 'Endpoint', 'Secret']) {
    const { result, request } = invoke({ Action: 'Inspect', [field]: {} });
    assert.equal(result.Code, 0, field); assert.equal(request, undefined, field);
  }
  assert.equal(invoke({ Action: 'Inspect', ImageConcurrency: 1 }).result.Code, 0);
  assert.equal(invoke({ Action: 'Queue' }).result.Code, 0);
});
test('unknown transport prefixes stay rejected and diagnostics contain only a bounded safe key', () => {
  for (const field of ['_UnknownTransport', '_CurrentUser', '_RequestIdentity', '<bad-key>\r\n'.repeat(20)]) {
    const { result, request } = invoke({ Action: 'Inspect', [field]: 'secret-value' });
    assert.equal(result.Code, 0);
    assert.equal(request, undefined);
    assert.match(result.Data.UnsupportedParameter, /^[A-Za-z0-9_.?-]{1,80}$/);
    assert.ok(!JSON.stringify(result).includes('secret-value'));
  }
});
test('missing malformed and circular input do not invoke the runtime', () => {
  for (const input of [undefined, null, {}, { Action: 'inspect' }, { Action: {} }, { Action: ['Inspect'] }]) {
    // Action数组不能因String转换成合法动作，因此另行限定JSON字段类型。
    const { result, request } = invoke(input);
    assert.equal(result.Code, 0);
    assert.equal(request, undefined);
  }
  const circular = { Action: 'Inspect' }; circular.self = circular;
  assert.equal(invoke(circular).result.Code, 0);
});
test('Plan and Save keep their exact field contracts and runtime error receipt', () => {
  assert.deepEqual(invoke({ Action: 'Plan', ExpectedRevision: 'b'.repeat(64),
    ImageConcurrency: 2, VideoConcurrency: 2, _RawBody: '{"ConfirmExecution":"forged"}' }).request.Param,
    { ExpectedRevision: 'b'.repeat(64), ImageConcurrency: 2, VideoConcurrency: 2 });
  assert.equal(invoke({ Action: 'Plan', ConfirmExecution: 'forged' }).result.Code, 0);
  const denied = { Code: 0, Msg: 'permission denied' };
  assert.equal(run({ Param: { Action: 'Save', ExpectedRevision: 'stale' },
    Method: { RunPlatformApiRuntime: () => denied } }), denied);
});
test('timeout actions never accept resource or identity overrides', () => {
  const Timeouts = { ImageBaselineSeconds: 330, VideoBaselineSeconds: 600, ImageQueueTimeoutSeconds: 3600, VideoQueueTimeoutSeconds: 3600 };
  const ExpectedRevision = 'a'.repeat(64);
  const plan = invoke({ Action: 'PlanTimeouts', ExpectedRevision, Timeouts });
  assert.deepEqual(plan.request, { RuntimeKey: 'LocalMediaLimits', Action: 'PlanTimeouts', Param: { ExpectedRevision, Timeouts } });
  const ConfirmExecution = `SAVE_LOCAL_MEDIA:nz:${ExpectedRevision}`;
  const save = invoke({ Action: 'SaveTimeouts', ExpectedRevision, Timeouts, ConfirmExecution });
  assert.deepEqual(save.request, { RuntimeKey: 'LocalMediaLimits', Action: 'SaveTimeouts', Param: { ExpectedRevision, Timeouts, ConfirmExecution } });
  assert.equal(invoke({ Action: 'SaveTimeouts', ExpectedRevision, Timeouts, ConfirmExecution, ImageConcurrency: 1 }).result.Code, 0);
  assert.equal(invoke({ Action: 'PlanTimeouts', ExpectedRevision, Timeouts, ConfirmExecution }).result.Code, 0);
});
test('measurement actions preserve exact identities and never expose internal approval preparation', () => {
  const fields = {
    InspectMeasurement: {},
    PlanMeasurement: { RequestId: 'original-id', ExpectedRevision: 'revision',
      Items: [{ BusinessId: 'original-business', WorkerId: 'image-1' }] },
    StartMeasurement: { RequestId: 'original-id', ExpectedRevision: 'revision',
      Items: [{ BusinessId: 'original-business', WorkerId: 'image-1' }], PlanSha256: 'hash', ConfirmExecution: 'start' },
    GetMeasurement: { PlanId: 'plan' },
    CancelMeasurement: { PlanId: 'plan', ConfirmExecution: 'cancel' },
    ApproveMeasurement: { PlanId: 'plan', ExpectedRevision: 'revision', ConfirmExecution: 'approve' }
  };
  for (const [Action, parameters] of Object.entries(fields)) {
    const { result, request } = invoke({ Action, ...parameters, _HttpMethod: 'POST', TestParam1: 'legacy' });
    assert.equal(result.Code, 1);
    assert.deepEqual(request, { RuntimeKey: 'LocalMediaLimits', Action, Param: parameters });
    for (const unknown of ['Samples', 'Approval', 'CurrentUser', 'MeasuredVramMiB', 'Endpoint']) {
      const denied = invoke({ Action, ...parameters, [unknown]: 'forged' });
      assert.equal(denied.result.Code, 0); assert.equal(denied.request, undefined);
    }
  }
  assert.equal(invoke({ Action: 'PrepareMeasurementApproval' }).result.Code, 0);
  assert.equal(invoke({ Action: 'GetMeasurement', RequestId: 'different-request' }).result.Code, 0);
});
