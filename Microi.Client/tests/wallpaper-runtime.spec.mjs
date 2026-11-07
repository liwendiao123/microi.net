import test from 'node:test';
import assert from 'node:assert/strict';
import { getWallpaperRuntime, prepareRuntimeWallpaper, previewRuntimeWallpaper, resolveWallpaperPolicy, wallpaperFlag } from '../src/utils/wallpaper-runtime.js';
import { canonicalPublicBrandingUrl, resolveLoginResourceUrl } from '../src/utils/login-branding.js';

const rows = [{ Id: 'a', ImgUrl: JSON.stringify({ Path: 'https://files.test/a.jpg' }) }, { Id: 'b', ImgUrl: 'https://files.test/b.jpg' }];
const fixture = () => ({ ApiBase: 'https://api.test', OsClient: 'tenant', GetCurrentUser: { Id: 'u' }, SysConfig: { LoginBgImg: 'https://files.test/login.jpg', DesktopBgImg: 'https://files.test/desktop.jpg' } });
const options = extra => ({ resolveUrl: value => value || '', requestCatalog: async () => ({ Code: 1, Data: rows }), preload: async () => true, random: () => .99, ...extra });

test('历史官方公开图片规范化保留路径，JSON与普通URL一致，客户HTTP和签名不变', () => {
    const old = 'https://static.itdos.com/itdos/img/a.jpg';
    assert.equal(canonicalPublicBrandingUrl(old), 'https://file.microi.net/itdos/img/a.jpg');
    for (const value of [old, {Path:old}, JSON.stringify([{Path:old}])]) assert.equal(resolveLoginResourceUrl(value), 'https://file.microi.net/itdos/img/a.jpg');
    for (const value of ['http://static.itdos.com/a.jpg','http://customer.test/a.jpg',old+'?signature=x',old+'#x','https://static.itdos.com:9443/a.jpg','https://user:pwd@static.itdos.com/a.jpg','https://static.itdos.com.customer.test/a.jpg']) assert.equal(canonicalPublicBrandingUrl(value),value);
});

test('随机空值继承而个人明确0/1覆盖系统，字符串开关保持兼容', () => {
    for (const value of [null, undefined, '', '  ', 'System', {}, 2]) assert.equal(wallpaperFlag(value), null);
    for (const value of [true, 1, '1', ' true ', 'ON', 'yes']) assert.equal(wallpaperFlag(value), true);
    for (const value of [false, 0, '0', ' false ', 'OFF', 'no']) assert.equal(wallpaperFlag(value), false);
    const store = fixture(); store.SysConfig.DesktopBgImgRandom = 1;
    for (const value of [null, undefined, '']) { store.GetCurrentUser.RandomDesktopBg = value; assert.equal(resolveWallpaperPolicy(store, 'desktop', String).random, true); }
    store.GetCurrentUser.RandomDesktopBg = 0; assert.equal(resolveWallpaperPolicy(store, 'desktop', String).random, false);
    store.SysConfig.DesktopBgImgRandom = 0; store.GetCurrentUser.RandomDesktopBg = 1; assert.equal(resolveWallpaperPolicy(store, 'desktop', String).random, true);
});

test('登录全局随机不会被历史固定目录Id锁死；桌面按自己的随机开关', async () => {
    const store = fixture(); store.SysConfig.LoginBgImgRandom = 1; store.GetCurrentUser.LoginWallpaper = 'a'; store.GetCurrentUser.RandomDesktopBg = 0;
    const login = await prepareRuntimeWallpaper(store, 'login', options());
    assert.equal(login.loginUrl, 'https://files.test/b.jpg');
    const desktop = await prepareRuntimeWallpaper(store, 'desktop', options());
    assert.equal(desktop.desktopUrl, 'https://files.test/a.jpg');
});

test('同document跨启动/玻璃消费者只请求并随机一次，新document重新随机', async () => {
    const store = fixture(); store.SysConfig.LoginBgImgRandom = 1;
    let requests = 0, draws = 0;
    const opts = options({ requestCatalog: async () => { requests++; return { Code: 1, Data: rows }; }, random: () => { draws++; return .99; } });
    const [one, two] = await Promise.all([prepareRuntimeWallpaper(store, 'login', opts), prepareRuntimeWallpaper(store, 'login', opts)]);
    assert.equal(one, two); assert.equal(requests, 1); assert.equal(draws, 1);
    await prepareRuntimeWallpaper(store, 'login', opts); assert.equal(draws, 1);
    const refreshed = fixture(); refreshed.SysConfig.LoginBgImgRandom = 1;
    assert.equal((await prepareRuntimeWallpaper(refreshed, 'login', options({ random: () => 0 }))).loginUrl, 'https://files.test/a.jpg');
});

test('预载结束前Promise不就绪，首屏可等待同一请求避免100%后跳图', async () => {
    const store = fixture(); store.SysConfig.LoginBgImgRandom = 1;
    let complete, resolved = false;
    const pending = prepareRuntimeWallpaper(store, 'login', options({ preload: () => new Promise(resolve => { complete = resolve; }) })).then(() => { resolved = true; });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(resolved, false); assert.equal(getWallpaperRuntime(store).loginUrl, '');
    complete(true); await pending; assert.equal(getWallpaperRuntime(store).loginUrl, 'https://files.test/b.jpg');
});

test('固定个人图片、目录图片与全局图片按来源逐项回退，缺项不强制随机', async () => {
    const store = fixture(); store.GetCurrentUser.DesktopBg = 'https://files.test/personal.jpg'; store.GetCurrentUser.LoginWallpaper = 'a';
    assert.equal((await prepareRuntimeWallpaper(store, 'desktop', options())).desktopUrl, store.GetCurrentUser.DesktopBg);
    store.GetCurrentUser.DesktopBg = ''; assert.equal((await prepareRuntimeWallpaper(store, 'desktop', options())).desktopUrl, 'https://files.test/a.jpg');
    store.GetCurrentUser.LoginWallpaper = 'missing'; assert.equal((await prepareRuntimeWallpaper(store, 'desktop', options())).desktopUrl, store.SysConfig.DesktopBgImg);
    const empty = fixture(); empty.SysConfig = {}; let requested = false;
    assert.equal((await prepareRuntimeWallpaper(empty, 'desktop', options({ requestCatalog: async () => { requested = true; return {}; } }))).desktopUrl, ''); assert.equal(requested, false);
});

test('目录异常和图片失败均有界回退，不修改个人或系统配置', async () => {
    const store = fixture(); store.SysConfig.LoginBgImgRandom = 1; const original = JSON.stringify(store);
    assert.equal((await prepareRuntimeWallpaper(store, 'login', options({ requestCatalog: async () => { throw Error('offline'); } }))).loginUrl, store.SysConfig.LoginBgImg);
    assert.equal(JSON.stringify(store), original);
    const other = fixture(); other.SysConfig.LoginBgImgRandom = 1; let attempts = 0;
    const value = await prepareRuntimeWallpaper(other, 'login', options({ preload: async () => { attempts++; return false; } }));
    assert.equal(value.loginUrl, other.SysConfig.LoginBgImg); assert.ok(attempts <= 3);
});

test('策略/账号改变及跨租户迟到图片不得覆盖新场景', async () => {
    const store = fixture(); let complete;
    const pending = prepareRuntimeWallpaper(store, 'desktop', options({ preload: () => new Promise(resolve => { complete = resolve; }) }));
    await new Promise(resolve => setImmediate(resolve));
    store.GetCurrentUser = { Id: 'other', DesktopBg: 'https://files.test/other.jpg' };
    await prepareRuntimeWallpaper(store, 'desktop', options()); complete(true); await pending;
    assert.equal(getWallpaperRuntime(store).desktopUrl, 'https://files.test/other.jpg');
    store.OsClient = 'newtenant'; assert.equal(getWallpaperRuntime(store).desktopUrl, '');
});

test('本document手选不写偏好，并使尚在途的旧随机结果失效', async () => {
    const store = fixture(); store.SysConfig.LoginBgImgRandom = 1; let complete;
    const pending = prepareRuntimeWallpaper(store, 'login', options({ preload: () => new Promise(resolve => { complete = resolve; }) }));
    await new Promise(resolve => setImmediate(resolve));
    previewRuntimeWallpaper(store, 'login', { Url: 'https://files.test/manual.jpg' }); complete(true); await pending;
    assert.equal(getWallpaperRuntime(store).loginUrl, 'https://files.test/manual.jpg');
    assert.equal(store.GetCurrentUser.LoginWallpaper, undefined);
});
