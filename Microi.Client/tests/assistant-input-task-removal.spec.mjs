import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parse } from '@vue/compiler-sfc';
import { createAssistantVoice, readAutoStop, saveAutoStop } from '../src/views/ai-engine/assistant-voice.js';
import { isTerminalBackgroundTask } from '../src/utils/background-task-display.js';

const source = fs.readFileSync(new URL('../src/layout/components/BackgroundTaskCenter.vue', import.meta.url), 'utf8');
const { descriptor } = parse(source);
const methods = descriptor.script.content.replaceAll('\r\n', '\n').split('    methods: {')[1].split('\n    }\n};')[0];

function fixture(confirmed) {
    const prompts = [], requests = [], errors = [], pages = [];
    const api = { PostAsync: async (_, body) => {
        requests.push(body);
        return body.Id === 'protected' ? { Code: 0, Msg: '保留素材' } : { Code: 1 };
    } };
    const confirm = async message => { prompts.push(message); if (!confirmed) throw new Error('cancel'); };
    const make = new Function('DiyCommon', 'ElMessageBox', 'ElMessage', 'isTerminalBackgroundTask', 'return {' + methods + '}');
    const vm = {
        ...make(api, { confirm }, { success() {}, error: text => errors.push(text) }, isTerminalBackgroundTask),
        $refs: {}, $t: (key, args) => key + JSON.stringify(args || {}),
        taskCount: 16, taskPage: 2, taskPageSize: 15, selectedTaskIds: [],
        tasks: [{ Id: 'done', Status: 'Succeeded' }, { Id: 'protected', Status: 'Failed' }, { Id: 'active', Status: 'Running' }],
        loadTasks: async page => pages.push(page)
    };
    return { vm, prompts, requests, errors, pages };
}

test('单项、勾选和清除已完成均只在确认后删除', async () => {
    const { vm, prompts, requests } = fixture(false);
    await vm.removeTasks(['done']);
    await vm.removeTasks(['done', 'protected']);
    await vm.clearCompleted();
    assert.equal(prompts.length, 3);
    assert.equal(requests.length, 0);
    assert.equal(vm.removingTasks, false);
});

test('任务批量删除排除活动和重复项，保留部分失败提示并回退空页', async () => {
    const { vm, requests, prompts, pages, errors } = fixture(true);
    vm.selectTasks(vm.tasks);
    assert.deepEqual(vm.selectedTaskIds, ['done', 'protected']);
    await Promise.all([vm.removeTasks(['active', 'done', 'done', 'protected']), vm.removeTasks(['done'])]);
    assert.deepEqual(requests, [{ Action: 'Remove', Id: 'done' }, { Action: 'Remove', Id: 'protected' }]);
    assert.equal(prompts.length, 1);
    assert.match(errors[0], /保留素材/);
    assert.deepEqual(pages, [1]);
    assert.deepEqual(vm.selectedTaskIds, []);
    vm.selectTasks([vm.tasks[0]]);
    vm.tasks[0].Status = 'Running';
    vm.pruneTaskSelection();
    assert.deepEqual(vm.selectedTaskIds, []);
});

test('自动停止默认关闭，保存本机偏好，拒绝存储时可继续输入', () => {
    const map = new Map();
    const browser = { localStorage: { getItem: key => map.get(key), setItem: (key, value) => map.set(key, value) } };
    assert.equal(readAutoStop(browser), false);
    saveAutoStop(browser, true);
    assert.equal(readAutoStop(browser), true);
    saveAutoStop(browser, false);
    assert.equal(readAutoStop(browser), false);
    const incognito = { get localStorage() { throw new Error('denied'); } };
    saveAutoStop(incognito, true);
    assert.equal(readAutoStop(incognito), false);
});

test('静音重连间隙可以停止，不会重启已取消的会话', async () => {
    const started = [];
    const voice = createAssistantVoice({ SpeechRecognition: class { start() { started.push(this); } } }, () => {}, assert.fail);
    voice.toggleInput(() => {});
    started[0].onresult({ results: [{ 0: { transcript: '一句话' }, isFinal: true }] });
    started[0].onend();
    voice.toggleInput();
    await new Promise(resolve => setTimeout(resolve, 220));
    assert.equal(started.length, 1);
});
