import assert from 'node:assert/strict';
import test from 'node:test';
import { addMobileDetailPhoneBinding, mobileDetailPhoneBindingErrors } from '../src/views/form-engine/diy-components/mobile-detail-phone-config.js';

const pair = { PersonField: 'Agent', PhoneField: 'AgentPhone' };
test('adding a phone binding preserves custom views, unknown extensions and their identity', () => {
    const views = [{ Scene: 'Detail', Device: 'PC', Layout: { Hero: { Title: '原详情' } } }, { Scene: 'Edit' }];
    const schema = { Views: views, Extension: { Keep: true }, MobileDetail: { Other: 'keep' } };
    addMobileDetailPhoneBinding(schema);
    assert.equal(schema.Views, views);
    assert.equal(schema.MobileDetail.Other, 'keep');
    assert.equal(schema.Extension.Keep, true);
    assert.equal(schema.MobileDetail.PhoneBindings[0].HidePhoneRow, true);
    assert.equal(schema.EnableViewSchema, undefined);
});
test('unconfigured modules are not mutated or rejected', () => {
    const schema = Object.freeze({ Views: [] });
    assert.deepEqual(mobileDetailPhoneBindingErrors(schema), []);
    assert.equal(schema.MobileDetail, undefined);
});
test('validation prevents missing fields, self-bindings, duplicates and invalid references', () => {
    for (const pairs of [[{}], [{ PersonField: 'Agent', PhoneField: 'agent' }], [pair, pair]]) {
        assert.ok(mobileDetailPhoneBindingErrors({ MobileDetail: { PhoneBindings: pairs } }).length);
    }
    assert.ok(mobileDetailPhoneBindingErrors({ MobileDetail: { PhoneBindings: [pair] } }, [{ Name: 'Agent' }]).length);
    assert.deepEqual(mobileDetailPhoneBindingErrors({ MobileDetail: { PhoneBindings: [pair] } }, [{ Name: 'Agent' }, { Name: 'AgentPhone' }]), []);
});
test('disabled drafts and no-phone-value display settings have predictable save semantics', () => {
    assert.deepEqual(mobileDetailPhoneBindingErrors({ MobileDetail: { PhoneBindings: [{ Enabled: false }] } }), []);
    assert.ok(mobileDetailPhoneBindingErrors({ MobileDetail: { PhoneBindings: [{ ...pair, ShowNumber: false, EnableDial: false }] } }).length);
});
