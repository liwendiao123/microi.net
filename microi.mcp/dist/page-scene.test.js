import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildPageDesign, normalizePageJsonObj } from './design-engine.js';
import { pageSceneNodeTypes, validatePageScene } from './page-scene.js';
test('MCP builds a native scene and preserves exact tree and separate data source', () => {
    const scene = { type: 'grid', style: { gridTemplateColumns: '2fr 1fr', background: 'linear-gradient(90deg,#8844ff,#3355ff)' }, mobileStyle: { gridTemplateColumns: '1fr' }, children: [{ type: 'metric', label: '收入', value: '{{revenue}}', hover: 'lift', pointer: 'glow' }] };
    const page = buildPageDesign({ title: '运营看板', scene, dataApi: '$ApiBase$/apiengine/dashboard-data' });
    const result = normalizePageJsonObj(page);
    assert.equal(result.ok, true);
    const widgets = result.value.wrapperList[0].widgetList;
    assert.deepEqual(widgets.find((x) => x.type === 'scene').widgetParams[1].value, scene);
    assert.equal(page.wrapperList[0].wrapperOption.surface, 'transparent');
    assert.equal(widgets.find((x) => x.type === 'scene').widgetParams[0].value, '$ApiBase$/apiengine/dashboard-data');
    assert.deepEqual(widgets.find((x) => x.type === 'html').widgetOption.fallbackFor, ['scene']);
});
test('scene validation rejects executable/unknown nodes, implicit media requests and excessive nesting', () => {
    for (const scene of [{ type: 'iframe' }, { type: 'block', script: 'alert(1)' }, { type: 'block', style: { background: 'url(https://example.test/x)' } }, { type: 'button', action: 'runScript' }, { type: 'block', repeatKey: 'constructor' }])
        assert.ok(validatePageScene(scene).length);
    const scene = { type: 'block', children: [] };
    let node = scene;
    for (let i = 0; i < 26; i++) {
        node.children = [{ type: 'block' }];
        node = node.children[0];
    }
    assert.ok(validatePageScene(scene).some(x => x.includes('depth')));
});
test('MCP and frontend share the same native node vocabulary', async () => {
    const source = await readFile(new URL('../../Microi.Client/src/views/page-engine/engine/utils/scene-runtime.js', import.meta.url), 'utf8');
    const match = source.match(/sceneNodeTypes = (\[[^\]]+\])/);
    assert.ok(match);
    assert.deepEqual(JSON.parse(match[1].replace(/'/g, '"')), pageSceneNodeTypes);
});
//# sourceMappingURL=page-scene.test.js.map