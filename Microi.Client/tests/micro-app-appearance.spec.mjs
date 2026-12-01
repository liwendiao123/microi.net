import test from 'node:test';
import assert from 'node:assert/strict';
import {getMicroAppAppearance, subscribeMicroAppTheme} from '../src/utils/micro-app-appearance.js';
import {applyUiDensity} from '../src/utils/ui-density.js';
import {applyFrameworkAppearance} from '../src/utils/framework-appearance.js';
import {setThemeColor} from '../src/utils/theme-color.js';
import {setCornerStyle} from '../src/utils/theme-shape.js';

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

test('宿主只转发已提交且有变化的外观，旧子应用回写 HTML 不触发新的主题消息', async () => {
    const priorDocument = globalThis.document;
    const priorComputedStyle = globalThis.getComputedStyle;
    const attributes = new Map();
    const properties = new Map();
    const classes = new Set();
    const root = {
        dataset: {},
        classList: {
            add: value => classes.add(value),
            remove: value => classes.delete(value),
            contains: value => classes.has(value),
        },
        style: {
            setProperty: (name, value) => properties.set(name, value),
            getPropertyValue: name => properties.get(name) || '',
            removeProperty: name => properties.delete(name),
        },
        setAttribute(name, value) {
            attributes.set(name, value);
            const key = name.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
            this.dataset[key] = value;
        },
        getAttribute: name => attributes.get(name) || null,
    };
    const preferences = {
        SysConfig: {
            ThemeMode: 'Dark', ThemeMaterial: 'Glass', ThemeColor: '#2563EB',
            CornerStyle: 'square', UiDensityScale: 105, DisableGradient: true, DisableShadow: true,
        },
    };
    globalThis.document = { documentElement: root };
    globalThis.getComputedStyle = () => root.style;
    const deliveries = [];
    const snapshot = [];
    const sync = () => new Promise(resolve => queueMicrotask(resolve));

    const stop = subscribeMicroAppTheme((value, changed) => {
        deliveries.push({ value, changed });
        if (!changed) return;
        root.setAttribute('data-mci-palette', 'legacy-app-write');
        root.style.setProperty('--mci-brand-primary', '#de0000');
        value.uiDensity.variables['--mci-ui-control-height'] = '999px';
    });
    try {
        assert.equal(deliveries[0].changed, false);
        applyFrameworkAppearance(preferences, {});
        await sync();
        await sync();
        assert.equal(deliveries.length, 2);
        assert.equal(deliveries[1].value.themeMode, 'dark');
        assert.equal(deliveries[1].value.themeTokens.material, 'glass');
        assert.equal(deliveries[1].value.themeTokens.cornerStyle, 'square');
        assert.equal(deliveries[1].value.themeTokens.disableGradient, true);
        assert.equal(deliveries[1].value.themeTokens.disableShadow, true);
        assert.equal(deliveries[1].value.uiDensity.scale, 105);

        const stopSecond = subscribeMicroAppTheme(value => snapshot.push(value));
        try {
            assert.equal(snapshot[0].themeColor, '#2563EB');
            assert.notEqual(snapshot[0].themePalette, 'legacy-app-write');
            assert.notEqual(snapshot[0].uiDensity.variables['--mci-ui-control-height'], '999px');
            applyFrameworkAppearance(preferences, {});
            await sync();
            assert.equal(snapshot.length, 1);

            setThemeColor('#8F2CD5', { mode: 'light' });
            setCornerStyle('round', { persist: false });
            applyUiDensity(110, { persist: false });
            await sync();
            assert.equal(snapshot.length, 2);
            assert.equal(snapshot[1].themeMode, 'light');
            assert.equal(snapshot[1].themeColor, '#8F2CD5');
            assert.equal(snapshot[1].themeTokens.cornerStyle, 'round');
            assert.equal(snapshot[1].uiDensity.scale, 110);
        } finally {
            stopSecond();
        }
        stop();
        setCornerStyle('square', { persist: false });
        await sync();
        assert.equal(deliveries.length, 3);
    } finally {
        stop();
        if (priorDocument === undefined) delete globalThis.document;
        else globalThis.document = priorDocument;
        if (priorComputedStyle === undefined) delete globalThis.getComputedStyle;
        else globalThis.getComputedStyle = priorComputedStyle;
    }
});
