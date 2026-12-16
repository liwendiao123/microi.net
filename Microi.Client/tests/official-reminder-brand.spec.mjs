import assert from 'node:assert/strict';
import test from 'node:test';
import { projectOfficialReminder } from '../src/utils/platform-reminder-inbox.js';

test('only the exact deployment projects official messages, keeping receipt identity', () => {
    const original = { Id:'event', Source:'Official', Title:'欢迎使用 Microi吾码', Content:'吾码官方', LinkText:'查看版本对比', LinkUrl:'https://microi.net/doc/edition-comparison.html' };
    for (const value of ['', undefined, 'CSWork', 'cswork ']) assert.equal(projectOfficialReminder(original, value), original);
    for (const source of ['Local', 'Parent']) {
        const item = { ...original, Source:source };
        assert.equal(projectOfficialReminder(item, 'cswork'), item);
    }
    const shown = projectOfficialReminder(original, 'cswork');
    assert.equal(shown.Id, original.Id);
    assert.equal(shown.Title, '欢迎使用 CSWork');
    assert.equal(shown.LinkUrl, 'https://www.chongstech.com/');
    assert.doesNotMatch(JSON.stringify(shown), /microi|吾码/i);
    assert.equal(original.Title, '欢迎使用 Microi吾码');
});
