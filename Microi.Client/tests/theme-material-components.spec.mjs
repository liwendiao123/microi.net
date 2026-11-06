import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileString } from 'sass';
import postcss from 'postcss';

const source=readFileSync(new URL('../src/styles/theme-material-components.scss',import.meta.url),'utf8');
const css=compileString(source,{logger:{warn(){},debug(){}}}).css;

test('组件材质规则经过真实Sass编译，完整作用域限定且不降低文字/业务像素透明度',()=>{
    const rules=[];postcss.parse(css).walkRules(rule=>rules.push(rule));
    assert.ok(rules.length>=15);
    for(const rule of rules){
        assert.ok(rule.selector.includes('data-mci-material'),`Unscoped rule: ${rule.selector}`);
        assert.doesNotMatch(rule.selector,/(?:^|[,\s])(?:img|canvas|video)(?:[,\s]|$)/);
        rule.walkDecls('opacity',()=>assert.fail('Whole containers and text must not be faded'));
    }
    assert.match(css,/--mci-material-control-border/);assert.match(css,/--mci-material-focus/);
    assert.doesNotMatch(css,/inset[^;{}]*(?:white|255,\s*255,\s*255)/);
});

test('真实编译保留输入焦点、微服务AppKey隔离与原生选项实色回退边界',()=>{
    const root=postcss.parse(css);
    const selected=selector=>{const result=[];root.walkRules(rule=>{if(rule.selector.includes(selector))result.push(rule);});return result;};
    assert.ok(selected(':focus-visible').some(rule=>rule.nodes.some(d=>d.prop==='outline'&&d.important&&d.value.includes('--mci-material-focus'))));
    assert.ok(selected('micro-app-body:has(').some(rule=>rule.selector.includes('microi-platform-service')));
    assert.ok(selected('option').some(rule=>rule.nodes.some(d=>d.prop==='background'&&d.value.includes('--mci-material-fallback-surface'))));
    // 完整DOM/hover/Tab/点击/Canvas/Solid恢复另由显式browser用例执行，不接入通用Node门禁浏览器依赖。
});
