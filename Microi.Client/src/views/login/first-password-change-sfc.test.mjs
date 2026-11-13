import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../../../package.json', import.meta.url));
const { parse, compileScript, compileStyle } = require('@vue/compiler-sfc');
const esbuild = require('esbuild');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '.');

test('真实 Vue SFC 编译 template/script/scoped CSS，弹窗接线可打包且无需浏览器副作用', async () => {
    const filename = path.join(root, 'FirstPasswordChangeDialog.vue');
    const { descriptor, errors } = parse(fs.readFileSync(filename, 'utf8'), { filename });
    assert.deepEqual(errors, []);
    const compiled = compileScript(descriptor, { id: 'first-password-change-905', inlineTemplate: true });
    assert.match(compiled.content, /onBeforeUnmount/);
    const css = compileStyle({ source: descriptor.styles[0].content, filename,
        id: 'data-v-first-password-change-905', scoped: true });
    assert.deepEqual(css.errors, []);
    assert.match(css.code, /min-height: 44px/);
    // write:false：只验证真实编译和导入图，不生成默认 dist、不启动浏览器/服务。
    const bundle = await esbuild.build({ entryPoints: [path.join(root, 'open-first-password-change.js')],
        bundle: true, write: false, format: 'esm', platform: 'browser', external: ['vue', 'element-plus'],
        plugins: [{ name: 'actual-vue-sfc', setup(build) {
            build.onLoad({ filter: /\.vue$/ }, args => {
                const parsed = parse(fs.readFileSync(args.path, 'utf8'), { filename: args.path });
                assert.deepEqual(parsed.errors, []);
                return { contents: compileScript(parsed.descriptor, { id: 'first-password-change-905', inlineTemplate: true }).content,
                    loader: 'js', resolveDir: path.dirname(args.path) };
            });
        } }] });
    assert.equal(bundle.errors.length, 0); assert.equal(bundle.outputFiles.length, 1);
    assert.match(bundle.outputFiles[0].text, /platform-first-password-change/);
    assert.match(bundle.outputFiles[0].text, /ReauthenticationRequired/);
});
