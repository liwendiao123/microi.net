import assert from 'node:assert/strict';
import test from 'node:test';
import { createMicroiV8 } from '../../../microi.skills/microi.v8.js';
import { createAssistantVoice } from '../../../Microi.Client/src/views/ai-engine/assistant-voice.js';
import { isMailboxQuestion } from '../../../Microi.Client/src/views/ai-engine/assistant-intent.js';
import { assistantFeatureVisible } from '../../../Microi.Client/src/utils/framework-functions.mjs';

test('微服务复用菜单授权，点击重验并按绑定表读取，业务条件只能收窄权限', async () => {
    const calls = [];
    let revoked = false;
    const page = {
        SysMenuId: 'menu', ModuleEngineKey: 'orders', DiyTableId: 'orders-table',
        Buttons: [
            {Id: 'finish', V8CodeShow: 'return V8.Form.State === 1', V8Code: 'return V8.Form.Total'},
            {Id: 'native'}, {Id: 'bad', V8CodeShow: 'throw Error("invalid")'}
        ]
    };
    const client = createMicroiV8({
        apiBase: 'https://test.invalid', osClient: 'tenant', token: 'fixture',
        requestAdapter: async ({url, data}) => {
            calls.push({url, data});
            return { statusCode: 200, data: revoked ? {Code: 0, Msg: 'revoked'} : {Code: 1, Data: page} };
        }
    });
    const menu = await client.ModuleEngine.Bind('orders');
    for (let i = 0; i < 1000; i++) assert.equal(menu.Can('finish', {State: 1}), true);
    assert.equal(calls.length, 1);
    assert.equal(menu.Can('unknown'), false);
    assert.equal(menu.Can('bad'), false);
    assert.equal(menu.Can('finish', {State: 2}), false);
    await assert.rejects(menu.RunButton('finish', {State: 2}), /不允许/);
    assert.equal(await menu.RunButton('finish', {State: 1, Total: 123}), 123);
    assert.equal(await menu.RunButton('native', {}, [], v8 => v8.SysMenuId), 'menu');
    assert.equal(calls.at(-1).data.Action, 'Require');
    await menu.GetTableData({ _SysMenuId: 'other', FormEngineKey: 'other', _Where: [['State', '=', 1]] });
    assert.equal(calls.at(-1).data._SysMenuId, 'menu');
    assert.equal(calls.at(-1).data.FormEngineKey, 'orders-table');
    revoked = true;
    await assert.rejects(menu.RunButton('native', {}, [], () => assert.fail('revoked')));
});

test('语音输入实时修订同一段，手动停止立即生效，短暂停顿后继续录音', async () => {
    const instances = [], states = [], words = [];
    let stopCount = 0;
    const voice = createAssistantVoice({
        SpeechRecognition: class {
            start() { instances.push(this); }
            abort() {}
            stop() { stopCount++; }
        }
    }, state => states.push(state.listening), assert.fail);
    const chunk = (transcript, isFinal = false) => ({ 0: { transcript }, isFinal });
    voice.toggleInput(text => words.push(text));
    const first = instances[0];
    assert.equal(first.interimResults, true);
    assert.equal(first.continuous, true);
    first.onresult({ resultIndex: 0, results: [chunk('今')] });
    first.onresult({ resultIndex: 0, results: [chunk('今天', true), chunk('几')] });
    first.onresult({ resultIndex: 1, results: [chunk('今天', true), chunk('几号', true)] });
    assert.deepEqual(words, ['今', '今天几', '今天几号']);
    first.onend();
    assert.equal(states.at(-1), true);
    await new Promise(resolve => setTimeout(resolve, 350));
    assert.equal(instances.length, 2);
    const second = instances[1];
    second.onresult({ resultIndex: 0, results: [chunk('了')] });
    assert.equal(words.at(-1), '今天几号了');
    voice.toggleInput();
    assert.equal(states.at(-1), false);
    assert.equal(stopCount, 1);
    second.onresult({ resultIndex: 0, results: [chunk('了？', true)] });
    second.onend();
    assert.equal(words.at(-1), '今天几号了？');
    assert.equal(states.at(-1), false);
    voice.toggleInput(() => {}, 'zh-CN', true);
    assert.equal(instances.at(-1).continuous, false);
    instances.at(-1).onend();
    assert.equal(states.at(-1), false);
    voice.stop();
});

test('停止后忽略旧事件，支持切换和取消长回复', () => {
    let active, spoken, state;
    const words = [], errors = [];
    const voice = createAssistantVoice({
        SpeechRecognition: class { start() { active = this; } abort() {} stop() { this.onend(); } },
        SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
        speechSynthesis: { speak(part) { spoken = part; }, cancel() {} }
    }, change => { state = change; }, message => errors.push(message));
    voice.toggleInput(text => words.push(text));
    assert.equal(state.listening, true);
    const event = {resultIndex: 0, results: [{0: {transcript: '今天有哪些邮件要回'}, isFinal: true}]};
    active.onresult(event);
    voice.stop();
    active.onresult(event);
    assert.deepEqual(words, ['今天有哪些邮件要回']);
    voice.read('first', '一'.repeat(500));
    const old = spoken;
    assert.equal(spoken.text.length, 160);
    voice.read('second', '另一条');
    old.onend();
    assert.equal(state.playing, 'second');
    spoken.onend();
    assert.equal(state.playing, '');
    assert.deepEqual(errors, []);
    createAssistantVoice({}, () => {}, msg => errors.push(msg)).toggleInput(() => {});
    assert.match(errors[0], /HTTPS/);
});

test('助手入口兼容既有隐藏项，邮件查询与写作分开路由', () => {
    assert.equal(assistantFeatureVisible({}, 'Music'), true);
    assert.equal(assistantFeatureVisible({HideFrameworkFunctions: '["AiMusic","Chat"]'}, 'Music'), false);
    assert.equal(assistantFeatureVisible({HideFrameworkFunctions: [{Key: 'AiImage'}]}, 'Video'), true);
    assert.equal(isMailboxQuestion('帮我看看今天有哪些邮件要回'), true);
    assert.equal(isMailboxQuestion('帮我写一封邮件，整理需求'), false);
});
