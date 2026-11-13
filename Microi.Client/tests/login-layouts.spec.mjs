import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { compile, computed, createSSRApp, h, reactive, toRefs } from "vue";
import { renderToString } from "@vue/server-renderer";
import { compileStyleAsync, parse } from "@vue/compiler-sfc";
import { baseParse } from '@vue/compiler-dom';
import postcss from 'postcss';
import { createI18n } from "vue-i18n";
import { platformUiMessages } from "../src/lang/platform-ui.js";
import { LOGIN_STYLES, resolveLoginStyle } from "../src/views/login/login-style.js";

const root = new URL("../src/views/login/", import.meta.url);
const businessSource = readFileSync(new URL("login-business.mixin.js", root), "utf8");

test('新增外观设置及登录文案在三种兜底语言中实际渲染', async () => {
    for (const locale of ['zh-CN', 'zh-TW', 'en']) {
        const i18n = createI18n({ legacy: false, locale, messages: platformUiMessages });
        const words = platformUiMessages[locale].Msg.FrameworkAppearance;
        for (const key of Object.keys(platformUiMessages['zh-CN'].Msg.FrameworkAppearance)) {
            assert.equal(typeof words[key], 'string', `${locale}:${key}`);
            assert.notEqual(i18n.global.t(`Msg.FrameworkAppearance.${key}`), `Msg.FrameworkAppearance.${key}`);
        }
        for (const style of ['Split', 'Console']) {
            const { descriptor } = parse(readFileSync(new URL(`layouts/${style}LoginLayout.vue`, root), 'utf8'));
            const layout = { props: { title: String, subtitle: String }, render: compile(descriptor.template.content) };
            const app = createSSRApp({ render: () => h(layout, { title: 'Microi' }) });
            app.use(i18n);
            const html = await renderToString(app);
            assert.ok(html.includes(words[style === 'Split' ? 'splitTagline' : 'consoleTitleFirst']));
            if (locale === 'en') assert.doesNotMatch(html, /让想法落地|专注当下|连接下一步|工作台|协作/);
        }
    }
});

function loadBusiness(extra = {}) {
    const stores = {
        diy: reactive({ CurrentTime: new Date(), DesktopBg: {}, OsClient: "tenant", WebTitle: "工作台", SysConfig: {}, SystemStyle: "Classic", GetCurrentUser: {} }),
        settings: reactive({ title: "工作台" }), user: {}, permission: {}
    };
    const source = businessSource.replace(/^import\s[\s\S]*?;\s*/gm, "")
        .replace("export function setupLoginState", "function setupLoginState")
        .replace("export default", "const loginBusinessMixin =");
    const result = vm.runInNewContext(source + "\n({ loginBusinessMixin, setupLoginState });", {
        config: {}, window: {}, computed, storeToRefs: toRefs,
        useDiyStore: () => stores.diy, useSettingsStore: () => stores.settings,
        useUserStore: () => stores.user, usePermissionStore: () => stores.permission,
        useRouter: () => ({ name: "router" }), useRoute: () => ({ name: "route" }),
        DiyCommon: {}, DiyApi: {}, isPasskeySupported: () => false,
        ...extra
    });
    return { ...result, stores };
}

test("登录模板显式个人值继承全局，空值、System 和未知配置兼容原界面", () => {
    assert.deepEqual(LOGIN_STYLES, ["Original", "Minimal", "Split", "Console"]);
    for (const style of LOGIN_STYLES) {
        assert.equal(resolveLoginStyle(undefined, style), style);
        assert.equal(resolveLoginStyle(style.toLowerCase(), "Split"), style);
    }
    assert.equal(resolveLoginStyle("System", "Minimal"), "Minimal");
    assert.equal(resolveLoginStyle("", "Console"), "Console");
    assert.equal(resolveLoginStyle(null, null), "Original");
    assert.equal(resolveLoginStyle("<script>", "Console"), "Original");
    assert.equal(resolveLoginStyle(undefined, "uninstalled-template"), "Original");
});

test("根登录显式执行共享 setup，Pinia 引用随当前租户及配置响应变化", async () => {
    const { setupLoginState, stores } = loadBusiness();
    const source = readFileSync(new URL("index.vue", root), "utf8");
    assert.match(source, /mixins:\s*\[loginBusinessMixin\]/);
    assert.match(source, /setup:\s*setupLoginState/);
    const state = setupLoginState();
    assert.equal(state.OsClient.value, "tenant");
    stores.diy.OsClient = "tenant-two";
    stores.diy.SysConfig = { LoginStyle: "Minimal" };
    assert.equal(state.OsClient.value, "tenant-two");
    assert.equal(state.SysConfig.value.LoginStyle, "Minimal");
    stores.diy.GetCurrentUser = { Account: "current" };
    assert.equal(state.GetCurrentUser.value.Account, "current");
    assert.equal(state.SystemStyle.value, "Classic");
});

test("四个视觉模板只呈现同一表单 slot，不复制认证、注册或租户业务", async () => {
    for (const style of LOGIN_STYLES) {
        const source = readFileSync(new URL(`layouts/${style}LoginLayout.vue`, root), "utf8");
        const { descriptor, errors } = parse(source);
        assert.deepEqual(errors, []);
        assert.doesNotMatch(source, /DiyCommon|DiyApi|PostAsync|localStorage|LoginWith|Token|v-model=/);
        const layout = { props: { title: String, subtitle: String }, render: compile(descriptor.template.content) };
        const app = createSSRApp({ render: () => h(layout, { title: "租户工作台" }, {
            default: () => h("form", { "data-shared-login": "yes" }, [h("input", { name: "account" }), h("button", "登录")])
        }) });
        app.use(createI18n({ legacy: false, locale: 'zh-CN', messages: platformUiMessages }));
        const html = await renderToString(app);
        assert.equal((html.match(/data-shared-login="yes"/g) || []).length, 1);
        assert.equal((html.match(/name="account"/g) || []).length, 1);
        assert.match(html, /登录/);
        for (const block of descriptor.styles) {
            const result = await compileStyleAsync({ source: block.content, filename: `${style}LoginLayout.vue`, id: "data-v-login", scoped: true });
            assert.deepEqual(result.errors, []);
        }
    }
    const index = parse(readFileSync(new URL("index.vue", root), "utf8")).descriptor;
    assert.doesNotThrow(() => compile(index.template.content));
    const stylesheet = await compileStyleAsync({
        source: readFileSync(new URL("login-layouts.scss", root), "utf8"),
        filename: new URL("login-layouts.scss", root).pathname,
        id: "data-v-login", scoped: true, preprocessLang: "scss"
    });
    assert.deepEqual(stylesheet.errors, []);
    const appearance = await compileStyleAsync({
        source: readFileSync(new URL("login-appearance.scss", root), "utf8"),
        filename: new URL("login-appearance.scss", root).pathname,
        id: "data-v-login", scoped: false, preprocessLang: "scss"
    });
    assert.deepEqual(appearance.errors, []);
    // scoped :global 祖先会丢弃后代，不能把隐藏图标错误编译成隐藏整个 html。
    assert.match(appearance.code, /html\[data-mci-disable-button-icon="?true"?\] #divLogin \.login-button-content/);
    assert.doesNotMatch(appearance.code, /html\[[^\]]+\]\s*\{[^}]*display:\s*none/);
});

test("共享登录保留验证码组合、错误刷新、重复提交保护与隐私阻止", async () => {
    const { loginBusinessMixin: mixin } = loadBusiness();
    for (const enabled of [1, true, "1", "true", false, "0"]) {
        let sent, completion, refreshed = 0, encrypted = 0;
        const model = {
            Account: "account", Pwd: "password", SysConfig: { EnableCaptcha: enabled },
            OsClient: "tenant", CaptchaId: "captcha", CaptchaValue: "4", LoginWaiting: false,
            DiyApi: { Login: () => "/api/SysUser/login" },
            DiyCommon: { IsNull: value => !value, Result: () => false, Tips: () => {}, Post: (_url, body, callback) => { sent = body; completion = callback({ Code: 0 }); } },
            diyStore: { IsPhoneView: false },
            encryptPassword: () => { encrypted++; return "rsa-password"; }, GetCaptcha: () => { refreshed++; },
            isEnabledFlag: mixin.methods.isEnabledFlag,
            HandleFirstPasswordChange: mixin.methods.HandleFirstPasswordChange
        };
        Object.defineProperty(model, "EnableCaptcha", { get: () => mixin.computed.EnableCaptcha.call(model) });
        await mixin.methods.Login.call(model);
        // 绑定真实首次改密协作者，并等待实际异步认证回调；不能吞掉缺依赖的异常。
        await completion;
        assert.equal(sent.Pwd, "rsa-password");
        assert.equal(sent.OsClient, "tenant");
        assert.equal(sent._ClientType, "PC");
        assert.equal(Object.hasOwn(sent, "_CaptchaId"), model.EnableCaptcha);
        assert.equal(refreshed, model.EnableCaptcha ? 1 : 0);
        assert.equal(model.LoginWaiting, false);
        assert.equal(model.LoginStage, "idle");
        model.LoginWaiting = true;
        await mixin.methods.Login.call(model);
        assert.equal(encrypted, 1);
        model.LoginWaiting = false;
        model.SysConfig.EnablePrivacyPolicy = 1;
        model.CheckPrivacyPolicy = false;
        await mixin.methods.Login.call(model);
        assert.equal(encrypted, 1);
    }
});

test("共享免密登录保留同一策略与认证后导航，不因模板切换创建旁路", async () => {
    let requests = 0, completed;
    const result = { Code: 1, Data: { Account: "account" } };
    const { loginBusinessMixin: mixin } = loadBusiness({ verifyWithPasskey: async () => { requests++; return result; } });
    const model = {
        OsClient: "tenant", IdentityLoginWaiting: "", SysConfig: { EnablePrivacyPolicy: 1 }, CheckPrivacyPolicy: false,
        DiyCommon: { Tips: () => {} }, diyStore: { IsPhoneView: true },
        ValidateIdentityLoginPolicy: mixin.methods.ValidateIdentityLoginPolicy,
        CompleteIdentityLogin: async value => { completed = value; }
    };
    await mixin.methods.LoginWithPasskey.call(model);
    assert.equal(requests, 0);
    model.CheckPrivacyPolicy = true;
    await mixin.methods.LoginWithPasskey.call(model);
    assert.equal(requests, 1);
    assert.equal(completed, result);
    assert.equal(model.IdentityLoginWaiting, "");
    const calls = [];
    const methodsModel = { CloseLoginMethods: () => calls.push("close"), LoginWithPasskey: () => calls.push("passkey"), OpenTotpLogin: () => calls.push("totp"), LoginWithFace: () => calls.push("face"), LoginWithExternal: key => calls.push(key), LoginWithFederated: key => calls.push(key) };
    for (const method of [{ key: "Passkey" }, { key: "Totp" }, { key: "Face" }, { provider: "Microi" }, { federated: true, connectionKey: "enterprise" }]) {
        mixin.methods.StartLoginMethod.call(methodsModel, { ...method, available: true });
    }
    assert.deepEqual(calls, ["close", "passkey", "close", "totp", "close", "face", "close", "Microi", "close", "enterprise"]);
    mixin.methods.StartLoginMethod.call(methodsModel, { key: "Passkey", available: false });
    assert.equal(calls.length, 10);
});

test('壁纸连续选择和卸载只应用最后有效预加载，不被旧图片迟到覆盖', async () => {
    const { loginBusinessMixin: mixin } = loadBusiness();
    const pending = new Map(), applied = [];
    const model = { WallpaperLoadVersion:1, WallpaperSelectionVersion:0, LoginComponentUnmounted:false,
        PreloadLoginWallpaper: url => new Promise(resolve => pending.set(url,resolve)),
        SetActiveLoginWallpaper: item => { applied.push(item.Id); return true; }, DiyCommon:{Tips(){}} };
    const first=mixin.methods.SelectLoginWallpaper.call(model,{Id:'old',Url:'old.jpg'});
    const last=mixin.methods.SelectLoginWallpaper.call(model,{Id:'new',Url:'new.jpg'});
    pending.get('new.jpg')(true); await last; pending.get('old.jpg')(true); await first;
    assert.deepEqual(applied,['new']);
    const leaving=mixin.methods.SelectLoginWallpaper.call(model,{Id:'leaving',Url:'leave.jpg'});
    model.LoginComponentUnmounted=true;pending.get('leave.jpg')(true);await leaving;
    assert.deepEqual(applied,['new']);
});

test('统一进入系统在权限和用户更新前冻结登录呈现，失败时允许继续预览', async () => {
    const events=[];
    const {loginBusinessMixin:mixin}=loadBusiness({ document:{body:{classList:{remove(){},add(){}}}},console:{error(){}} });
    const model={SystemStyle:'Classic',LoginResult:{Data:{Account:'a'}},
        freezeLoginPresentation:value=>events.push(`freeze:${value}`),
        DiyCommon:{IsNull:value=>!value,Tips(){},DisposeVideoLogin(){}},$t:value=>value,
        diyStore:{setState(){},setLastLoginAccount(){},setCurrentUser(){events.push('write-user');}},
        userStore:{async ensureAuthorizationSnapshot(){events.push('authorize');throw new Error('fixture permission failure');},setRoles(){}}};
    assert.equal(await mixin.methods.GotoSystem.call(model),false);
    assert.deepEqual(events,['freeze:true','authorize','freeze:false']);
});

test('登录生命周期显式启用匿名外观，卸载清预览并保留真实身份', () => {
    const {loginBusinessMixin:mixin}=loadBusiness({window:{addEventListener(){},removeEventListener(){},location:{search:''}},
        document:{body:{classList:{remove(){}}}},$(){return{css(){}};},setTimeout(){return 1;},clearTimeout(){}});
    const user={Id:'existing-user',ThemeColor:'#2563eb'};
    const model={diyStore:{GetCurrentUser:user,loginAppearancePreview:{ThemeColor:'#a855f7'},setState(){},getLastLoginAccount(){return'';}},
        DiyCommon:{IsNull:value=>!value,ShowVideo:()=>false},LoadRememberedAccounts(){},RefreshCurrentAccountAvatar(){},$nextTick:fn=>fn(),timers:[],WallpaperLoadVersion:0,WallpaperSelectionVersion:0};
    mixin.mounted.call(model);
    assert.equal(model.diyStore.loginAppearanceActive,true);
    mixin.beforeUnmount.call(model);
    assert.equal(model.diyStore.loginAppearanceActive,false);
    assert.equal(Object.keys(model.diyStore.loginAppearancePreview).length,0);
    assert.equal(model.diyStore.GetCurrentUser,user);
});

test('登录主题设置只有一个稳定实例，必须位于可切换模板之外以保留连续预览', () => {
    const {descriptor}=parse(readFileSync(new URL('index.vue',root),'utf8'));
    const ast=baseParse(descriptor.template.content),panels=[];
    function visit(node,parents=[]){
        if(node.type===1 && node.tag==='ThemeSelect')panels.push({node,parents});
        for(const child of node.children||[])visit(child,[...parents,node]);
    }
    visit(ast);
    assert.equal(panels.length,1,'一个登录页只应有一个主题设置实例');
    assert.equal(panels[0].parents.some(node=>node.type===1 && node.tag==='component'),false,'模板切换不能卸载主题设置');
    assert.ok(panels[0].node.props.some(prop=>prop.type===6 && prop.name==='ref' && prop.value?.content==='loginThemeSettings'));
});

test('紧凑登录方式入口保留实体底与12px说明，模板和去图标切换不依赖透明白字', async () => {
    const {descriptor}=parse(readFileSync(new URL('index.vue',root),'utf8'));
    const style=descriptor.styles.find(block=>!block.src);
    const compiled=await compileStyleAsync({source:style.content,filename:'login/index.vue',id:'data-v-login',scoped:true,preprocessLang:'scss'});
    assert.deepEqual(compiled.errors,[]);
    const rules=[];postcss.parse(compiled.code).walkRules(rule=>rules.push(rule));
    const declarations=rule=>Object.fromEntries(rule.nodes.filter(node=>node.type==='decl').map(node=>[node.prop,node.value]));
    const entry=rules.find(rule=>rule.selector==='.identity-login-button[data-v-login]');
    assert.match(declarations(entry)['background-color'],/^#[0-9a-f]{6}$/i,'渐变下方必须有实体深底');
    for(const rule of rules.filter(rule=>rule.selector==='.identity-login-button__copy small[data-v-login]')){
        assert.equal(declarations(rule).color,'inherit');
        assert.ok(parseFloat(declarations(rule)['font-size'])>=12);
    }
    const layouts=readFileSync(new URL('login-layouts.scss',root),'utf8');
    assert.match(layouts,/\.identity-login-button__copy small, \.identity-login-button__arrow \{ color: inherit; \}/);
    const appearance=readFileSync(new URL('login-appearance.scss',root),'utf8');
    assert.match(appearance,/\.identity-login-button \{ grid-template-columns: minmax\(0, 1fr\) 12px; \}/);
});
