import assert from 'node:assert/strict';
import test from 'node:test';
import { estimateFormDialogHeight, normalizeFormDialogHeight, resolveFormDialogHeight } from '../src/views/form-engine/form-dialog-size.js';
const fields = (count, tab) => Array.from({ length: count }, (_, i) => ({ Name: `${tab || 'field'}${i}`, Component: 'Text', Visible: 1, Tab: tab }));

test('safe dialog lengths accept unitless pixels, viewport, percent and typography units; style fragments use auto', () => {
    for (const [input, expected] of [[600, '600px'], [' 75% ', '75%'], ['80dvh', '80dvh'], ['40REM', '40rem'], ['12.5em', '12.5em']]) assert.equal(normalizeFormDialogHeight(input), expected);
    for (const input of [null, undefined, '', 0, -1, NaN, Infinity, {}, 'url(x)', '600px;color:red', 'var(--height)', 'calc(100vh - 1px)', '100001px']) assert.equal(normalizeFormDialogHeight(input), '');
});
test('auto sizing uses the largest group including shared fields, independent of selected tab or row values', () => {
    const all = [...fields(4, 'small'), ...fields(28, 'large'), ...fields(2)];
    const full = estimateFormDialogHeight({ Column: 2 }, all);
    assert.equal(full, estimateFormDialogHeight({ Column: 2, ActiveTab: 'small' }, all));
    assert.equal(full, estimateFormDialogHeight({ Column: 2, ActiveTab: 'large' }, all.map(f => ({ ...f, Value: 'loaded' }))));
    assert.ok(parseInt(full) > parseInt(estimateFormDialogHeight({ Column: 2 }, fields(4))));
    assert.equal(full, estimateFormDialogHeight({ Column: 2 }, [...fields(30, 'large'), ...fields(4, 'small') ]));
});
test('small forms remain compact, hidden fields do not inflate them, heavy controls reserve actual room', () => {
    const small = estimateFormDialogHeight({ Column: 2 }, fields(4));
    assert.ok(parseInt(small) <= 340);
    assert.equal(small, estimateFormDialogHeight({ Column: 2 }, [...fields(4), ...fields(50).map(f => ({ ...f, Visible: 0 }))]));
    assert.ok(parseInt(estimateFormDialogHeight({}, [...fields(4), { Component: 'TableChild', Visible: 1 }])) > parseInt(small));
    assert.equal(resolveFormDialogHeight({ table: { FormOpenHeight: 'bad' }, fields: fields(4) }), small);
    assert.equal(resolveFormDialogHeight({ height: 500, table: { FormOpenHeight: '80%' } }), '500px');
});
