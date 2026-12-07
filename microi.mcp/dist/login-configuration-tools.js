import { z } from 'zod';
const externalMethods = ['Microi', 'Gitee', 'WeChat', 'WeCom', 'GitHub', 'DingTalk', 'Feishu'];
const externalMethodSet = new Set(externalMethods);
const packagedEnterpriseMethods = new Set(['DingTalk', 'Feishu']);
const bindingEngineKey = 'platform-external-login-binding';
const minimumEnterpriseBindingVersion = 'v1.2.1';
export const loginMethodKeys = ['Password', 'Sms', 'Passkey', 'Totp', ...externalMethods, 'Sso', 'Face', 'AccessKey'];
const publicApplicationFields = {
    WeCom: ['WeComCorpId', 'WeComAgentId'],
    DingTalk: ['DingTalkAppKey'],
    Feishu: ['FeishuAppId'],
};
const externalGuide = (method, name, userAction, providerConsole, scope) => ({
    Method: method, Name: name,
    Settings: ['IdentityVerificationEnabled', 'ExternalLoginEnabled', `${method}LoginEnabled`, `DisableLogin${method}`,
        ...(publicApplicationFields[method] ?? [])],
    PrivateSettings: publicApplicationFields[method] ? [] : [`Login.${method}.ClientId`, `Login.${method}.Scope`],
    SecretKeys: method === 'Microi' ? [] : [`Login.${method}.ClientSecret`],
    UserAction: userAction, ProviderConsole: providerConsole, ...(scope ? { Scope: scope } : {}),
    ...(method === 'WeCom' ? { MinimumVersion: '9.1.12' } : {}),
    ApplicationDependencies: ['app.microi.sys-config', 'app.microi.saas-engine', 'microi-platform-service'],
});
export const loginConfigurationGuides = [
    {
        Method: 'Password', Name: '账号密码', Settings: ['PwdShortestLength', 'PwdContainNumber', 'PwdContainSpecial', 'PwdContainUpperLower'],
        PrivateSettings: [], SecretKeys: [], UserAction: '本人输入原密码；重置他人密码须独立管理员权限。不能查询或回传真实密码。',
        ProviderConsole: '无需第三方平台', ApplicationDependencies: ['app.microi.sys_user', 'app.microi.sys-config'],
    },
    {
        Method: 'Sms', Name: '手机号与短信验证码', Settings: [], PrivateSettings: ['Sms.Aliyun.SignName', 'Sms.Aliyun.TemplateCode'],
        SecretKeys: ['Sms.Aliyun.AccessKeyId', 'Sms.Aliyun.AccessKeySecret'],
        UserAction: '用户完成图形验证码并输入实际收到的短信；不得模拟验证码或替用户接收短信。',
        ProviderConsole: '短信服务、签名与模板需在供应商后台开通；真实送达独立验收。',
        ApplicationDependencies: ['app.microi.saas-engine', 'app.microi.sys-config'],
    },
    {
        Method: 'Passkey', Name: 'Windows Hello / Face ID / Touch ID / 安全密钥',
        Settings: ['IdentityVerificationEnabled', 'PasskeyEnabled', 'DisableLoginPasskey'],
        PrivateSettings: ['Login.Passkey.RpId', 'Login.Passkey.Origins'], SecretKeys: [],
        UserAction: '本人在个人中心登记，并在自己的设备完成系统认证。AI 不能代录指纹、人脸或创建本人设备凭据。',
        ProviderConsole: '前端使用可信 HTTPS，RP ID 与实际前端域名、Origins 精确匹配；不需要模型 Docker。',
        ApplicationDependencies: ['app.microi.sys-config', 'app.microi.saas-engine', 'microi-platform-service'],
    },
    {
        Method: 'Totp', Name: 'Authenticator 动态口令',
        Settings: ['IdentityVerificationEnabled', 'AuthenticatorTotpEnabled', 'DisableLoginAuthenticator'],
        PrivateSettings: ['Login.Authenticator.Issuer'], SecretKeys: [],
        UserAction: '本人在个人中心用 Authenticator 扫码登记并输入实际动态码；配置完成不等于本人已登记。',
        ProviderConsole: '标准 TOTP 应用，无需外部 OAuth 客户端或模型 Docker。',
        ApplicationDependencies: ['app.microi.sys-config', 'app.microi.saas-engine', 'microi-platform-service'],
    },
    externalGuide('Microi', 'Microi 官方账号', '本人绑定本地账号后，在官方授权窗口逐次确认授权。', '每个部署登记独立公共 ClientId、精确回调与 PKCE S256，不配置或分发共享 ClientSecret。', 'openid profile email'),
    externalGuide('Gitee', 'Gitee 授权登录', '本人先绑定 Gitee，再退出并完成真实授权登录。', '登记本部署 OAuth 应用与精确回调。', 'user_info'),
    externalGuide('WeChat', '微信开放平台网站扫码', '本人先绑定微信，再退出并实际扫码登录。', '使用已审核的网站应用、微信登录权限与授权回调域名；不是企业微信应用。', 'snsapi_login'),
    externalGuide('WeCom', '企业微信自建应用扫码', '本人先绑定企业成员身份，再退出并实际扫码登录。', '配置本企业自建网页应用、可信回调域名、可信 IP、成员可见范围；MCP 不代替企业微信后台。'),
    externalGuide('GitHub', 'GitHub 授权登录', '本人先绑定 GitHub，再退出并完成真实授权登录。', '登记本部署 OAuth App 与精确回调。', 'read:user user:email'),
    externalGuide('DingTalk', '钉钉授权登录', '本人先绑定钉钉，再退出并通过钉钉授权登录。', '在钉钉开放平台配置企业应用、精确回调和获取个人信息权限 Contact.User.Read，并核对成员可见范围。', 'openid'),
    externalGuide('Feishu', '飞书授权登录', '本人先绑定飞书，再退出并通过飞书授权登录。', '在飞书开放平台配置企业自建应用、精确回调和用户基本信息只读权限，发布后核对成员可见范围。', 'contact:user.base:readonly'),
    {
        Method: 'Sso', Name: '企业 OIDC / SAML2 / CAS 身份联邦', Settings: ['diy_sso'],
        PrivateSettings: [], SecretKeys: [],
        UserAction: '用户在实际企业身份源认证；绑定/JIT、默认角色及回收策略应显式确认。',
        ProviderConsole: '按入站/出站方向及协议配置 issuer、redirect/ACS/service、证书或 Secret Key；读取 microi-sso 专项。',
        ApplicationDependencies: ['app.microi.sso'],
    },
    {
        Method: 'Face', Name: '服务端严格人脸与活体',
        Settings: ['IdentityVerificationEnabled', 'FaceVerificationEnabled'],
        PrivateSettings: ['Login.Face.Provider', 'Login.Face.ApiBase'], SecretKeys: ['Login.Face.ApiKey'],
        UserAction: '本人在真实供应商页面完成登记、活体和授权；离线测试不能证明真实人脸通过。',
        ProviderConsole: '使用独立 Microi Face Gateway v1 或已授权供应商；与设备 Passkey 分开。',
        ApplicationDependencies: ['app.microi.sys-config', 'app.microi.saas-engine', 'microi-platform-service'],
    },
    {
        Method: 'AccessKey', Name: '固定页面浏览器访问密钥', Settings: [], PrivateSettings: [], SecretKeys: [],
        UserAction: '本人创建有限期、最小 scope 的访问密钥；明文只创建时返回一次，不是管理员密码或通用登录 Token。',
        ProviderConsole: '复用 microi_list_my_access_keys / microi_create_my_access_key / microi_revoke_my_access_key。',
        ApplicationDependencies: ['app.microi.sys_user'],
    },
];
function object(value) {
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}
function switchValue(value) {
    if ([true, 1, '1'].includes(value))
        return true;
    if ([false, 0, '0'].includes(value))
        return false;
    return null;
}
function singleActiveRow(value) {
    const envelope = object(value);
    return Array.isArray(envelope.Data) && envelope.Data.length === 1 && Number(envelope.Total) === 1
        ? object(envelope.Data[0]) : null;
}
function bindingVersionSupportsEnterpriseLogin(version) {
    if (typeof version !== 'string' || !/^v?\d+\.\d+\.\d+$/.test(version))
        return false;
    const parts = version.replace(/^v/, '').split('.').map(Number);
    const minimum = minimumEnterpriseBindingVersion.slice(1).split('.').map(Number);
    const difference = parts.map((part, index) => part - minimum[index]).find(value => value !== 0);
    return parts.every(Number.isSafeInteger) && (difference ?? 0) >= 0;
}
function callbackUrl(apiBase, osClient, provider) {
    if (typeof apiBase !== 'string' || !apiBase.trim())
        return null;
    try {
        const url = new URL(apiBase.trim());
        if (url.username || url.password || url.search || url.hash
            || !(url.protocol === 'https:' || url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
            return null;
        url.pathname = url.pathname.replace(/\/+$/, '') + '/api/ExternalLogin/Callback';
        url.searchParams.set('OsClient', osClient);
        url.searchParams.set('Provider', provider);
        return url.toString();
    }
    catch {
        return null;
    }
}
function sameCallback(expected, actual) {
    if (!actual)
        return false;
    try {
        const provided = new URL(expected), canonical = new URL(actual);
        return !provided.username && !provided.password && !provided.hash
            && provided.origin === canonical.origin && provided.pathname === canonical.pathname
            && [...provided.searchParams].length === 2
            && ['OsClient', 'Provider'].every(key => provided.searchParams.getAll(key).length === 1
                && provided.searchParams.get(key) === canonical.searchParams.get(key));
    }
    catch {
        return false;
    }
}
export function registerLoginConfigurationTools(server, client, context) {
    // 只读发现入口集中说明固定身份合同；公开设置、私密普通值及 Secret 继续使用既有受权写入工具。
    server.tool('microi_get_login_configuration', '只读盘点当前租户的登录方式与配置步骤，包括账号密码、短信、Passkey、Authenticator/TOTP、Microi、Gitee、微信、企业微信、GitHub、钉钉 DingTalk、飞书 Feishu、企业 SSO、严格人脸及访问密钥。返回公开字段、私密设置 Key、HasSecret 元信息、本人操作和固定回调核对。配置前先盘点，随后复用管理员数据、接口引擎和专用 Secret 工具完成已授权写入并回读。密钥、Token 和密码始终保持私密。', {
        method: z.enum(['All', ...loginMethodKeys]).default('All'),
        includeCurrent: z.boolean().default(true).describe('读取当前租户安全能力、有效系统设置 Id/ApiBase 与密钥元信息；false 仅返回配置指南，不进行网络访问。'),
        expectedCallbackUrl: z.string().max(2048).optional().describe('可选：用户登记的回调地址。仅固定外部 Provider 支持核对；不保存或覆盖 sys_config.ApiBase，错误回调不能改写为任意目的地。'),
    }, async ({ method, includeCurrent, expectedCallbackUrl }) => {
        const selected = loginConfigurationGuides.filter(item => method === 'All' || item.Method === method);
        const enterpriseMethods = selected.filter(item => packagedEnterpriseMethods.has(item.Method));
        const enterpriseSettingNames = [...new Set(enterpriseMethods.flatMap(item => item.Settings))];
        if (expectedCallbackUrl && !externalMethodSet.has(method)) {
            return { isError: true, content: [{ type: 'text', text: '核对回调时须明确指定一个固定外部 Provider；SSO 使用专项连接协议。' }] };
        }
        const issues = [];
        let capabilities = {}, config = {};
        let settings = [];
        let secretMetadataRead = false;
        let currentReadComplete = false;
        let verifiedFields = null;
        let bindingEngineRead = false;
        let bindingEngine = null;
        if (includeCurrent) {
            // 安装包可能落后且总开关可能关闭。并行读最小 Schema 和绑定接口元信息，不能用配置字段代替运行时证明。
            const [capabilityRead, configRead, privateRead, schemaRead, bindingRead] = await Promise.allSettled([
                client.readLoginCapabilities(),
                client.administerTableData({ operation: 'query', tableName: 'sys_config', query: {
                        _Where: [['IsEnable', '=', 1], ['IsDeleted', '=', 0]],
                        _SelectFields: ['Id', 'ApiBase', 'IsEnable', 'ExternalLoginEnabled'], _PageSize: 2,
                    } }),
                client.listServerPrivateSettings(),
                enterpriseMethods.length ? client.getDbSchema({
                    detail: 'fields', tableNames: ['sys_config'], fieldNames: enterpriseSettingNames,
                }) : null,
                enterpriseMethods.length ? client.administerTableData({ operation: 'query', tableName: 'sys_apiengine', query: {
                        _Where: [['ApiEngineKey', '=', bindingEngineKey], ['IsDeleted', '=', 0]],
                        _SelectFields: ['ApiEngineKey', 'Version', 'IsEnable', 'AllowAnonymous', 'StopHttp', 'Lock'], _PageSize: 2,
                    } }) : null,
            ]);
            const externalCatalogRead = capabilityRead.status === 'fulfilled' && capabilityRead.value.Code === 1
                && Array.isArray(object(capabilityRead.value.Data).ExternalProviders);
            if (capabilityRead.status === 'fulfilled' && capabilityRead.value.Code === 1
                && (!selected.some(guide => externalMethodSet.has(guide.Method)) || externalCatalogRead)) {
                capabilities = object(capabilityRead.value.Data);
            }
            else
                issues.push('能力读取失败：核对当前租户登录会话、运行版本及责任应用，不能把读取失败当作未开启。');
            if (configRead.status === 'fulfilled' && configRead.value.Code === 1) {
                const row = singleActiveRow(configRead.value.Data);
                if (row && typeof row.Id === 'string' && row.Id.trim())
                    config = row;
                else
                    issues.push('有效系统设置不唯一或读取不完整，停止自动选择配置记录。');
            }
            else
                issues.push('系统设置只读盘点失败：需要当前租户有效管理员会话，不绕过权限。');
            if (privateRead.status === 'fulfilled' && privateRead.value.Code === 1 && Array.isArray(privateRead.value.Data)) {
                settings = privateRead.value.Data.map(object);
                secretMetadataRead = true;
            }
            else
                issues.push('私密设置元信息读取失败，不读取普通表中的 Secret 或把未知状态当成不存在。');
            if (enterpriseMethods.length) {
                if (schemaRead.status === 'fulfilled' && schemaRead.value?.Code === 1) {
                    const tables = schemaRead.value.Data?.Tables;
                    if (Array.isArray(tables) && tables.length === 0)
                        verifiedFields = new Set();
                    else if (Array.isArray(tables) && tables.length === 1 && tables[0].Name?.toLowerCase() === 'sys_config') {
                        const fields = tables[0]._Fields ?? tables[0].Fields;
                        if (Array.isArray(fields))
                            verifiedFields = new Set(fields.flatMap(field => typeof field.Name === 'string' ? [field.Name.toLowerCase()] : []));
                    }
                }
                if (!verifiedFields)
                    issues.push('系统设置 Schema 读取失败，不能把未知字段状态当成已安装或缺失。');
                if (bindingRead.status === 'fulfilled' && bindingRead.value?.Code === 1) {
                    const envelope = object(bindingRead.value.Data);
                    bindingEngine = singleActiveRow(envelope);
                    bindingEngineRead = Array.isArray(envelope.Data) && Number.isSafeInteger(envelope.Total)
                        && Number(envelope.Total) === envelope.Data.length;
                }
                if (!bindingEngineRead)
                    issues.push('外部身份绑定接口元信息读取不完整，不能确认 SaaS 引擎已就绪。');
            }
            currentReadComplete = issues.length === 0;
        }
        const currentProviders = Array.isArray(capabilities.ExternalProviders) ? capabilities.ExternalProviders.map(object) : [];
        const guides = selected.map(guide => {
            const current = currentProviders.find(item => item.Key === guide.Method);
            const callback = externalMethodSet.has(guide.Method) ? callbackUrl(config.ApiBase, context.osClient, guide.Method) : null;
            const expectedCallbackMatches = expectedCallbackUrl ? sameCallback(expectedCallbackUrl, callback) : null;
            const isEnterpriseMethod = packagedEnterpriseMethods.has(guide.Method);
            const missingSettings = verifiedFields ? guide.Settings.filter(name => !verifiedFields.has(name.toLowerCase())) : null;
            const bindingEngineReady = bindingEngineRead ?
                bindingEngine?.ApiEngineKey === bindingEngineKey && bindingVersionSupportsEnterpriseLogin(bindingEngine.Version)
                    && switchValue(bindingEngine.IsEnable) === true && switchValue(bindingEngine.StopHttp) === true
                    && switchValue(bindingEngine.AllowAnonymous) === false && switchValue(bindingEngine.Lock) === true : null;
            const externalLoginEnabled = switchValue(capabilities.ExternalLoginEnabled) ?? switchValue(config.ExternalLoginEnabled);
            const runtimeAdvertised = current ? true
                : !Array.isArray(capabilities.ExternalProviders) || externalLoginEnabled === false && capabilities.ExternalLoginEnabled == null
                    ? null : false;
            const blockers = [
                ...(!currentReadComplete ? ['租户管理员盘点未完成，请先核对连接、身份和读取错误。'] : []),
                ...(runtimeAdvertised === null ? ['当前后端未能确认该供应商。请核对登录总开关与目标 API 版本。']
                    : !runtimeAdvertised ? ['当前后端未公布该供应商，需部署支持该协议的吾码 API。'] : []),
                ...(missingSettings?.length ? ['安装或更新官方「系统设置」，并核对「SaaS 引擎」版本。'] : []),
                ...(bindingEngineReady === false ? ['更新官方「SaaS 引擎」，回读受管外部身份绑定接口版本与安全状态。'] : []),
                ...(!callback || expectedCallbackMatches === false ? ['核对当前租户的权威 ApiBase 与供应商登记的完整回调。'] : []),
            ];
            const factorFlag = { Passkey: 'PasskeyEnabled', Totp: 'TotpEnabled', Face: 'FaceEnabled' }[guide.Method];
            return {
                ...guide,
                ...(includeCurrent ? {
                    Current: {
                        ...(['Password', 'Sms', 'Sso', 'AccessKey'].includes(guide.Method) ? {
                            DetailedInspectionRequired: true,
                            InspectionNote: '本入口提供配置责任与步骤；密码策略、短信实际送达、SSO连接及本人访问密钥仍须通过各自专项工具读取与验收。',
                        } : {}),
                        ...(factorFlag ? {
                            Enabled: typeof capabilities[factorFlag] === 'boolean' ? capabilities[factorFlag] : null,
                            RequiresPersonalEnrollment: true,
                        } : {}),
                        ...(externalMethodSet.has(guide.Method) ? {
                            RuntimeAdvertised: isEnterpriseMethod ? runtimeAdvertised : !!current, Enabled: current ? current.Enabled === true : null,
                            Configured: current ? current.Configured === true : null, Available: current ? current.Available === true : null,
                            CallbackUrl: callback,
                            CanProceedWithConfiguration: currentReadComplete && !!current && !!callback
                                && expectedCallbackMatches !== false
                                && (!isEnterpriseMethod || missingSettings?.length === 0 && bindingEngineReady === true),
                            ...(expectedCallbackUrl ? { ExpectedCallbackMatches: expectedCallbackMatches } : {}),
                            ...(isEnterpriseMethod ? {
                                ExternalLoginEnabled: externalLoginEnabled,
                                MissingSettingsFields: missingSettings,
                                BindingEngineVersion: typeof bindingEngine?.Version === 'string' ? bindingEngine.Version : null,
                                BindingEngineReady: bindingEngineReady,
                                ConfigurationBlockers: blockers,
                            } : {}),
                        } : {}),
                        Secrets: guide.SecretKeys.map(key => {
                            const item = settings.find(row => row.ConfigKey === key);
                            return { ConfigKey: key, Exists: secretMetadataRead ? !!item : null, IsSecret: item ? item.IsSecret === true || item.IsSecret === 1 : null,
                                HasSecret: item ? item.HasSecret === true || item.HasSecret === 1 : null,
                                IsEnabled: item ? item.IsEnabled === true || item.IsEnabled === 1 : null };
                        }),
                    },
                } : {}),
            };
        });
        const payload = {
            Code: 1, ReadOnly: true, Tenant: context.osClient, SessionSystem: 'DiyToken',
            CurrentReadRequested: includeCurrent, CurrentReadComplete: currentReadComplete,
            ReadCoverage: ['当前租户唯一启用系统设置', '原生身份能力与固定Provider目录', '私密设置元信息；不读取值或密文',
                ...(enterpriseMethods.length ? ['当前租户的钉钉/飞书设置 Schema 与受管绑定接口元信息'] : [])],
            ...(includeCurrent ? { ConfigRecordId: typeof config.Id === 'string' ? config.Id : null } : {}),
            Methods: guides, Issues: issues,
            ConfigurationWorkflow: [
                '先核对目标租户、实际前后端版本、责任应用与实时 Schema；缺字段走商城升级，不能假称已安装。',
                '用 microi_admin_table_data 按字段更新唯一有效 sys_config 中的公开开关与应用标识，使用精确确认并回读。',
                'Secret：microi_manage_server_private_secret Save，只在用户已提供且授权时提交；只回读 HasSecret/IsSecret/IsEnabled，不回显原文。',
                '兼容的非 Secret 私密参数：microi_run_engine 调用 platform-tenant-system-settings Action=SaveNonSecret；不得把 Secret 交给此动作。',
                '固定外部回调由有效 sys_config.ApiBase 生成；用户提供的地址只核对，不为通过验证擅自改全局 ApiBase。',
                '配置就绪后再启用对应能力、显示入口，并再次回读能力；Configured 仅代表配置齐备，不代表第三方凭据或扫码已验证。',
                '本人绑定、设备验证、短信收取及第三方后台登记须分别完成；只在真实授权回调和退出后登录成功后标记真实登录通过。',
            ],
            ReportStateOptions: ['配置已保存', '运行能力已回读', '供应商后台待核对', '本人绑定/登记待完成', '真实登录已验收'],
        };
        return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] };
    });
}
//# sourceMappingURL=login-configuration-tools.js.map