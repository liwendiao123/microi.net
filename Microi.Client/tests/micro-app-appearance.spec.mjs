import test from 'node:test';
import assert from 'node:assert/strict';
import {getMicroAppAppearance} from '../src/utils/micro-app-appearance.js';
import {applyUiDensity} from '../src/utils/ui-density.js';

test('微服务Loading接收固定骨架令牌，Solid清空且不传入任意宿主样式',()=>{
 const previous=globalThis.getComputedStyle;globalThis.getComputedStyle=()=>({getPropertyValue:key=>key.startsWith('--mci-skeleton-')?'rgba(255,255,255,.12)':''});
 try{const root={dataset:{mciMaterial:'glass'}};for(const key of ['skeletonSurface','skeletonHeader','skeletonBase','skeletonHighlight'])assert.equal(getMicroAppAppearance(root)[key],'rgba(255,255,255,.12)');root.dataset.mciMaterial='solid';for(const key of ['skeletonSurface','skeletonHeader','skeletonBase','skeletonHighlight'])assert.equal(getMicroAppAppearance(root)[key],'');}finally{if(previous===undefined)delete globalThis.getComputedStyle;else globalThis.getComputedStyle=previous;}
});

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
test('玻璃快照仅传固定语义颜色，Solid清除新令牌且不携带壁纸或可执行样式',()=>{
    const previous=globalThis.getComputedStyle;
    const values={'--mci-material-control':'rgba(16,19,24,.24)','--mci-material-row-hover':'rgba(7,10,14,.3)','--mci-material-text':'#f1f4f8','--mci-material-text-secondary':'#d8dfe8','--mci-material-text-muted':'#bdc7d5','--mci-material-control-border':'rgba(0,0,0,.6)','--mci-material-focus':'#79b8ff','--mci-material-primary-bg':'rgba(20,70,120,.7)','--mci-material-primary-hover':'rgba(20,70,120,.8)','--mci-material-primary-text':'#fff','--mci-material-wallpaper':'url(secret-wallpaper)','--unused':'do-not-pass'};
    globalThis.getComputedStyle=()=>({getPropertyValue:name=>values[name]||''});
    try {
        const root={dataset:{mciMaterial:'liquid'}};
        const value=getMicroAppAppearance(root);
        for(const [name,key] of [['materialControl','--mci-material-control'],['materialRowHover','--mci-material-row-hover'],['materialText','--mci-material-text'],['materialTextSecondary','--mci-material-text-secondary'],['materialTextMuted','--mci-material-text-muted'],['materialControlBorder','--mci-material-control-border'],['materialFocus','--mci-material-focus']])assert.equal(value[name],values[key]);
        for(const [name,key] of [['materialPrimaryBg','--mci-material-primary-bg'],['materialPrimaryHover','--mci-material-primary-hover'],['materialPrimaryText','--mci-material-primary-text']])assert.equal(value[name],values[key]);
        assert.ok(!JSON.stringify(value).includes('secret-wallpaper'));assert.ok(!JSON.stringify(value).includes('do-not-pass'));
        root.dataset.mciMaterial='solid';const solid=getMicroAppAppearance(root);
        for(const name of ['materialControl','materialRowHover','materialText','materialTextSecondary','materialTextMuted','materialControlBorder','materialFocus','materialPrimaryBg','materialPrimaryHover','materialPrimaryText'])assert.equal(solid[name],'');
    } finally {if(previous===undefined)delete globalThis.getComputedStyle;else globalThis.getComputedStyle=previous;}
});
