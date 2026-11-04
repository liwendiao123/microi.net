import assert from 'node:assert/strict';
import test from 'node:test';
import { getLoginAppearanceUser, rememberLoginAppearance, rememberLoginAppearancePatch, loginAppearanceStorageKey } from '../src/utils/login-appearance.js';

function fixture() {
    const values = new Map();
    globalThis.localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
    const store = { ApiBase: 'https://one.example/', OsClient: 'TenantA', Token: 'session', GetCurrentUser: {} };
    return { store, values };
}

test('退出后只恢复最后成功用户的外观白名单，不恢复身份权限或凭据', () => {
    const { store, values } = fixture();
    const user = { Id: 'u1', ThemeColor: '#2563eb', ThemeMode: '', LoginStyle: 'Console', DisableShadow: 0, UiDensityScale: null, LoginWallpaper: 'wall-a', Account: 'private', Pwd: 'private', Token: 'private', _RoleLimits: ['private'] };
    rememberLoginAppearance(store, user);
    store.Token = ''; store.GetCurrentUser = {};
    const preview = getLoginAppearanceUser(store);
    assert.equal(preview.LoginStyle, 'Console');
    assert.equal(preview.DisableShadow, 0);
    assert.equal(preview.UiDensityScale, null);
    assert.equal(preview.ThemeMode, '');
    assert.equal(preview.LoginWallpaper, 'wall-a');
    const serialized = values.get(loginAppearanceStorageKey(store));
    assert.doesNotMatch(serialized, /private|Account|Pwd|Token|RoleLimits/);
    assert.equal(store.GetCurrentUser.Id, undefined);
});

test('API与租户隔离，空值保留继承语义，不能因失败或空用户替换最后快照', () => {
    const { store } = fixture();
    rememberLoginAppearance(store, { Id: 'u1', LoginStyle: 'Split', ThemeColor: '', DisableShadow: null });
    rememberLoginAppearance(store, {});
    store.Token = '';
    assert.equal(getLoginAppearanceUser(store).LoginStyle, 'Split');
    store.ApiBase = 'https://two.example';
    assert.deepEqual(getLoginAppearanceUser(store), {});
    store.ApiBase = 'https://one.example'; store.OsClient = 'tenant-b';
    assert.deepEqual(getLoginAppearanceUser(store), {});
});

test('匿名面板仅当前会话预览，真实登录使用新账号且不沿用匿名预览', () => {
    const { store, values } = fixture();
    rememberLoginAppearance(store, { Id: 'u1', LoginStyle: 'Split', ThemeColor: '#2563eb' });
    const before = [...values.entries()];
    store.Token = ''; store.loginAppearancePreview = { LoginStyle: 'Minimal', DisableShadow: 1 };
    assert.equal(getLoginAppearanceUser(store).LoginStyle, 'Minimal');
    assert.deepEqual([...values.entries()], before);
    store.Token = 'new-session'; store.GetCurrentUser = { Id: 'u2', LoginStyle: 'Console', ThemeColor: null };
    assert.deepEqual(getLoginAppearanceUser(store), store.GetCurrentUser);
});

test('损坏、未知版本、非白名单或复杂值不能成为登录外观状态', () => {
    const { store, values } = fixture();
    store.Token = '';
    const key = loginAppearanceStorageKey(store);
    values.set(key, '{broken'); assert.deepEqual(getLoginAppearanceUser(store), {});
    values.set(key, JSON.stringify({ version: 99, userId: 'u', preferences: { LoginStyle: 'Console' } }));
    assert.deepEqual(getLoginAppearanceUser(store), {});
    rememberLoginAppearance({ ...store, Token: 'session' }, { Id: 'u', ThemeColor: { unsafe: true }, LoginStyle: 'Console', _IsAdmin: true });
    const result = getLoginAppearanceUser(store);
    assert.equal(result.ThemeColor, undefined);
    assert.equal(result._IsAdmin, undefined);
    assert.equal(result.LoginStyle, 'Console');
});

test('登录路由残留旧会话仍允许匿名预览，不能把旧权限交给外观解析器', () => {
    const { store, values } = fixture();
    store.GetCurrentUser = { Id: 'u1', LoginStyle: 'Console', ThemeMode: 'dark', _RoleLimits: ['private'] };
    store.loginAppearanceActive = true;
    store.loginAppearancePreview = { LoginStyle: 'Minimal', ThemeMode: 'light' };
    const preview = getLoginAppearanceUser(store);
    assert.equal(preview.LoginStyle, 'Minimal');
    assert.equal(preview.ThemeMode, 'light');
    assert.equal(preview._RoleLimits, undefined);
    assert.equal(values.size, 0);
    store.loginAppearanceActive = false;
    assert.equal(getLoginAppearanceUser(store).LoginStyle, 'Console');
});

test('API路径保持大小写隔离，含凭据或查询的地址不持久化', () => {
    const { store, values } = fixture();
    store.ApiBase = 'https://one.example/ApiA';
    rememberLoginAppearance(store, { Id: 'u1', LoginStyle: 'Split' });
    store.Token = '';store.ApiBase = 'https://one.example/apia';
    assert.deepEqual(getLoginAppearanceUser(store), {});
    for (const api of ['https://user:private@one.example','https://one.example?token=private','https://one.example#private']) {
        assert.equal(loginAppearanceStorageKey({...store,ApiBase:api}), '');
    }
    assert.equal(values.size,1);
});

test('偏好成功回执只合并已确认字段，不把并发等待或失败的乐观值写进快照', () => {
    const { store } = fixture();
    store.GetCurrentUser = { Id: 'u1', LoginStyle: 'Original', ThemeColor: '#123456' };
    rememberLoginAppearance(store, store.GetCurrentUser);
    store.GetCurrentUser = { Id: 'u1', LoginStyle: 'Console', ThemeColor: '#abcdef' };
    rememberLoginAppearancePatch(store, { ThemeColor: '#abcdef' });
    store.Token = '';
    const cached = getLoginAppearanceUser(store);
    assert.equal(cached.ThemeColor, '#abcdef');
    assert.equal(cached.LoginStyle, 'Original');
});
