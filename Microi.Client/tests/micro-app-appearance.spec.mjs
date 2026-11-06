import test from 'node:test';
import assert from 'node:assert/strict';
import {getMicroAppAppearance} from '../src/utils/micro-app-appearance.js';
import {applyUiDensity} from '../src/utils/ui-density.js';

test('微服务外观快照传递真实密度、边角与开关，彼此独立',()=>{
    const root={dataset:{mciCornerStyle:'square',mciDisableGradient:'true',mciDisableShadow:'false'}};
    applyUiDensity(90,{persist:false});
    const first=getMicroAppAppearance(root);
    assert.equal(first.uiDensity.scale,90);
    assert.equal(first.uiDensity.variables['--mci-ui-control-height'],'25.2px');
    assert.equal(first.cornerStyle,'square');
    assert.equal(first.disableGradient,true);
    assert.equal(first.disableShadow,false);
    first.uiDensity.variables['--mci-ui-control-height']='999px';
    assert.equal(getMicroAppAppearance(root).uiDensity.variables['--mci-ui-control-height'],'25.2px');
    applyUiDensity(110,{persist:false});
    assert.equal(getMicroAppAppearance(root).uiDensity.scale,110);
    applyUiDensity(100,{persist:false});
});
test('微服务快照传递白名单材质及语义表面，实色或未知材质不复活旧玻璃值',()=>{
    const previous=globalThis.getComputedStyle;
    globalThis.getComputedStyle=()=>({getPropertyValue:name=>({'--mci-material-surface':'rgba(255, 255, 255, .84)','--mci-material-overlay':'rgba(255, 255, 255, .94)','--mci-material-border':'rgba(100, 116, 139, .4)','--mci-material-blur':'24px','--mci-material-saturation':'1.08'}[name]||'')});
    try {
        const root={dataset:{mciMaterial:'frosted'}};
        const value=getMicroAppAppearance(root);assert.equal(value.material,'frosted');assert.equal(value.materialSurface,'rgba(255, 255, 255, .84)');assert.equal(value.materialBlur,'24px');assert.equal(value.materialSaturate,'1.08');
        for(const material of ['solid','unknown','',undefined]) {root.dataset.mciMaterial=material;const next=getMicroAppAppearance(root);assert.equal(next.material,'solid');assert.equal(next.materialSurface,'');assert.equal(next.materialBlur,'0px');}
    } finally {if(previous===undefined)delete globalThis.getComputedStyle;else globalThis.getComputedStyle=previous;}
});
