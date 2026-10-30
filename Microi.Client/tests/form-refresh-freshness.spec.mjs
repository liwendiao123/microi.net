import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const source = fs.readFileSync(new URL('../src/views/form-engine/diy-form.vue', import.meta.url), 'utf8');
function method(name, next) {
    const start = source.indexOf(`        async ${name}(`);
    if (start < 0) return undefined;
    const end = source.indexOf(`        ${next}(`, start);
    return vm.runInNewContext(`({${source.slice(start, end).trim().replace(/,$/, '')}})`, {}).valueOf()[name];
}
const hydrate = method('GetAllDataAfter', 'CommonV8CodeChange');
const refreshTemplate = method('RefreshFieldTemplate', 'async RunFieldTemplateEngine');
function deferred() {
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    return { promise, resolve };
}
function fixture() {
    const calls = [], ticks = [];
    const c = {
        TableRowId: 'device-a', FormMode: 'View', _formDataLoadGeneration: 1,
        FormDiyTableModel: { Id: 'previous-device', Status: 'old' },
        GetDiyTableRowModelFinish: false, FieldActiveTab: 'iot',
        DiyCommon: { IsNull: v => v == null || v === '', DefaultFieldNames: ['Id'],
            DiyFieldConfigStrToJson() {}, Base64DecodeDiyField() {} },
        DiyFieldStrToJson(field, data) { this.FormDiyTableModel[field.Name] = data[field.Name]; },
        $nextTick(fn) { ticks.push(fn); }, StartProgressiveTabRender() {},
        RefreshFieldTemplate: refreshTemplate,
        RunFieldTemplateEngine(field, row) {
            const pending = deferred();
            calls.push({ field: field.Name, row: { ...row }, ...pending });
            return pending.promise;
        }
    };
    const fields = [
        { Name: 'Snapshot', Config: {}, V8TmpEngineForm: 'read snapshot' },
        { Name: 'Status', Config: {} }
    ];
    return { c, calls, ticks, fields, flush() { while (ticks.length) ticks.shift()(); } };
}

test('refresh waits for the current snapshot before notifying child tables that the form is ready', async () => {
    const f = fixture();
    let notified = false;
    const done = hydrate.call(f.c, { Data: f.fields }, { Id: 'device-a', Status: 'new' }, () => { notified = true; });
    await Promise.resolve(); await Promise.resolve();
    assert.equal(f.c.GetDiyTableRowModelFinish, false);
    assert.equal(f.calls[0].row.Id, 'device-a');
    assert.equal(f.calls[0].row.Status, 'new');
    f.calls[0].resolve('offline snapshot');
    await done; f.flush();
    assert.equal(f.c.FormDiyTableModel.Snapshot_TmpEngineResult, 'offline snapshot');
    assert.equal(f.c.GetDiyTableRowModelFinish, true);
    assert.equal(notified, true);
});

test('a late response from an earlier refresh cannot replace the new snapshot for the same record', async () => {
    const f = fixture();
    const old = hydrate.call(f.c, { Data: f.fields }, { Id: 'device-a' }, () => { throw Error('stale callback'); });
    f.c._formDataLoadGeneration++;
    const latest = hydrate.call(f.c, { Data: f.fields }, { Id: 'device-a' });
    f.calls[1].resolve('offline'); await latest;
    f.calls[0].resolve('old online'); await old; f.flush();
    assert.equal(f.c.FormDiyTableModel.Snapshot_TmpEngineResult, 'offline');
});

for (const reason of ['record', 'unmount']) {
    test(`discard pending snapshot after ${reason} changes`, async () => {
        const f = fixture();
        const done = hydrate.call(f.c, { Data: f.fields }, { Id: 'device-a' });
        if (reason === 'record') { f.c.TableRowId = 'device-b'; f.c._formDataLoadGeneration++; }
        else f.c._isDestroyed = true;
        f.calls[0].resolve('device-a response'); await done;
        assert.equal(f.c.FormDiyTableModel.Snapshot_TmpEngineResult, undefined);
        assert.equal(f.c.GetDiyTableRowModelFinish, false);
    });
}

test('forms without templates still populate fields and finish normally', async () => {
    const f = fixture();
    await hydrate.call(f.c, { Data: [f.fields[1]] }, { Id: 'device-a', Status: 'new' });
    assert.equal(f.c.FormDiyTableModel.Status, 'new');
    assert.equal(f.c.FormDiyTableModel.Id, 'device-a');
    assert.equal(f.c.GetDiyTableRowModelFinish, true);
});

test('field refreshes within one form generation also keep the latest result', async () => {
    const f = fixture();
    const first = refreshTemplate.call(f.c, f.fields[0]);
    const second = refreshTemplate.call(f.c, f.fields[0]);
    f.calls[1].resolve('new'); await second;
    f.calls[0].resolve('old'); await first;
    assert.equal(f.c.FormDiyTableModel.Snapshot_TmpEngineResult, 'new');
});

test('deferred completion callback is invalidated if another refresh starts before nextTick', async () => {
    const f = fixture();
    let notified = false;
    const done = hydrate.call(f.c, { Data: f.fields }, { Id: 'device-a' }, () => { notified = true; });
    f.calls[0].resolve('offline'); await done;
    f.c._formDataLoadGeneration++;
    f.flush();
    assert.equal(notified, false);
});

test('a handled template error replaces the old display and allows a later retry', async () => {
    const f = fixture();
    f.c.FormDiyTableModel.Snapshot_TmpEngineResult = 'old online';
    const failed = hydrate.call(f.c, { Data: f.fields }, { Id: 'device-a' });
    // RunFieldTemplateEngine already catches template errors and returns null.
    f.calls[0].resolve(null); await failed;
    assert.equal(f.c.FormDiyTableModel.Snapshot_TmpEngineResult, null);
    f.c._formDataLoadGeneration++;
    const retried = hydrate.call(f.c, { Data: f.fields }, { Id: 'device-a' });
    f.calls[1].resolve('offline'); await retried;
    assert.equal(f.c.FormDiyTableModel.Snapshot_TmpEngineResult, 'offline');
});

test('V8 initialization rejection does not leave a stale result or block child table loading', async () => {
    const f = fixture(), notices = [];
    f.c.DiyCommon.Tips = (...args) => notices.push(args);
    f.c.FormDiyTableModel.Snapshot_TmpEngineResult = 'old online';
    f.c.RunFieldTemplateEngine = async () => { throw new Error('initialization failed'); };
    await hydrate.call(f.c, { Data: f.fields }, { Id: 'device-a' });
    assert.equal(f.c.FormDiyTableModel.Snapshot_TmpEngineResult, null);
    assert.equal(f.c.GetDiyTableRowModelFinish, true);
    assert.equal(notices.length, 1);
});
