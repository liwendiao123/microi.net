import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { parse } from '@vue/compiler-sfc';
import { matchesSearchFieldArea } from '../src/views/form-engine/utils/search-field-area.mjs';

const prefix = '../src/views/form-engine/';

for (const filename of ['diy-search.vue', 'diy-mobile-search.vue', 'mixins/diy-table-state.mixin.js']) {
    test(`${filename} defaults unassigned search fields to the internal area`, () => {
        const source = fs.readFileSync(new URL(prefix + filename, import.meta.url), 'utf8');
        const script = filename.endsWith('.vue') ? parse(source).descriptor.script.content : source;
        const sandbox = { module: {}, matchesSearchFieldArea, debounce: callback => callback, _: { find: (fields, predicate) => fields.find(predicate) } };
        vm.runInNewContext(script.replace(/^import[\s\S]*?from\s+["'][^"']+["'];?\s*/gm, '').replace('export default', 'module.exports ='), sandbox);
        const context = {
            SearchFieldIds: [
                { Id: 'missing' }, { Id: 'empty', DisplayType: '' }, { Id: 'null', DisplayType: null },
                { Id: 'inner', DisplayType: 'In' }, { Id: 'outer', DisplayType: 'Out' }, 'legacy', null,
                { Id: 'hidden', Hide: true }, { Id: 'builtin', DisplayType: '' }
            ],
            DiyFieldList: ['missing', 'empty', 'null', 'inner', 'outer', 'legacy', 'hidden'].map(Id => ({ Id })),
            DiyCommon: { IsNull: value => value == null || value === '', SysDefaultField: [{ Id: 'builtin' }] },
            IsSearchTextInput: () => false,
            IsSearchOptionControl: () => false,
            $emit() {},
        };
        const list = sandbox.module.exports.computed.GetSearchFieldList.call(context);
        const inside = ['missing', 'empty', 'null', 'inner', 'legacy'];
        if (filename.endsWith('.vue')) inside.push('builtin');
        assert.deepEqual(Array.from(list('', 'In'), field => field.Id), inside);
        assert.deepEqual(Array.from(list('', 'Out'), field => field.Id), ['outer']);
    });
}
