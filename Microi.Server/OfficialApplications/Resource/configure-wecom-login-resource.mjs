import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { selectMonotonicPackageVersion } from './package-version-monotonic.mjs';
import { externalBindingVersion } from './configure-microi-login-resource.mjs';

const resourceRoot = path.dirname(fileURLToPath(import.meta.url));
const releaseTime = '2026-11-17 14:00:00';
const definitions = [
  ['WeComLoginEnabled', '01M7M0E300Z01CEWP0ZE66XH78', '启用企业微信登录', 'int', 'Switch', 1711,
    '使用企业微信自建应用扫码登录已绑定账号；先配置 CorpId、AgentId 和安全与服务接入中的 Login.WeCom.ClientSecret。'],
  ['WeComCorpId', '01M7M0EE0CMFHVN4W68NS7A2XX', '企业微信 CorpId', 'varchar(128)', 'Text', 1712,
    '企业微信管理后台的企业 ID。公开应用标识；与 AgentId 配套配置，不能填写应用 Secret。'],
  ['WeComAgentId', '01M7M0ESF6PGM0VV8V9AW19D6A', '企业微信 AgentId', 'varchar(32)', 'Text', 1713,
    '企业微信自建网页应用的正整数 AgentId。应用应开启企业微信授权登录并配置可信回调域名和成员可见范围。'],
  ['DisableLoginWeCom', '01M7M0F4D7WCJRJS4HWK222767', '关闭企业微信登录入口', 'int', 'Switch', 5810,
    '默认显示企业微信登录入口；开启本开关后隐藏。入口显示与 WeComLoginEnabled 能力开关、应用凭据配置分别判断。'],
];

export const wecomFieldNames = Object.freeze(definitions.map(item => item[0]));
export const wecomSecretTemplate = Object.freeze({
  Id: '0d3e4b94-9688-4a68-9a31-c1c61e881a57', CreateTime: releaseTime, IsDeleted: 0,
  ConfigKey: 'Login.WeCom.ClientSecret', ConfigValue: '', ValueType: 'String',
  Category: '安全与服务接入',
  Description: '当前租户企业微信自建应用 Secret；CorpId 和 AgentId 在普通系统设置维护，填写真实 Secret 后启用。',
  IsPublic: 0, IsSecret: 1, IsEnabled: 0, Sort: 325, ValueSource: 'OfficialDefault',
});

function configureFields(pkg, name, officialMetadata) {
  const table = pkg.DiyTables.find(item => item.Name.toLowerCase() === 'sys_config');
  const ddl = pkg.DDLStatements.find(item => item.TableName.toLowerCase() === 'sys_config' && /CREATE\s+TABLE/i.test(item.DDL));
  if (!table || !ddl) throw new Error('企业微信资源缺少系统设置表或建表声明');
  let ordinal = Math.max(0, ...pkg.PhysicalColumns.filter(item => item.TABLE_NAME.toLowerCase() === 'sys_config')
    .map(item => Number(item.ORDINAL_POSITION) || 0));
  for (const [fieldName, fieldId, label, type, component, sort, description] of definitions) {
    const sourceField = officialMetadata?.DiyFields?.find(item => item.Name === fieldName);
    if (officialMetadata && (!sourceField || sourceField.Id !== fieldId || sourceField.Type !== type)) {
      throw new Error(`官方母版字段与已审核定义不一致：${fieldName}`);
    }
    let field = pkg.DiyFields.find(item => item.TableId === table.Id && item.Name === fieldName);
    if (!field) {
      field = sourceField ? structuredClone(sourceField) : {
        Id: fieldId, CreateTime: releaseTime, TableWidth: 200, Readonly: 0, Encrypt: 0,
        InTableEdit: 0, Unique: 0, NameConfirm: 0,
      };
      pkg.DiyFields.push(field);
    }
    const hidePrototype = pkg.DiyFields.find(item => item.TableId === table.Id && item.Name === 'DisableLoginWeChat');
    const enabledPrototype = pkg.DiyFields.find(item => item.TableId === table.Id && item.Name === 'WeChatLoginEnabled');
    const loginGroup = pkg.DiyFields.find(item => item.TableId === table.Id && item.Name === 'InterfaceLoginExperienceGroup');
    if (!enabledPrototype || !loginGroup) throw new Error('企业微信资源缺少既有登录分组');
    Object.assign(field, {
      TableId: table.Id, TableName: table.Name, Name: fieldName, Label: label,
      Type: type, Component: component, Visible: 1, AppVisible: 1, NotEmpty: 0,
      Tab: (fieldName === 'DisableLoginWeCom' ? hidePrototype || loginGroup : enabledPrototype).Tab,
      Sort: fieldName === 'DisableLoginWeCom' && name === 'saas-engine'
        ? (hidePrototype ? Number(hidePrototype.Sort) + 5 : Number(loginGroup.Sort) + 195) : sort,
      Description: description,
    });
    if (component === 'Switch') field.DefaultValue = '0';
    delete field.FormWidth;
    let column = pkg.PhysicalColumns.find(item => item.TABLE_NAME.toLowerCase() === 'sys_config' && item.COLUMN_NAME === fieldName);
    if (!column) {
      column = { TABLE_NAME: 'sys_config', COLUMN_NAME: fieldName, ORDINAL_POSITION: ++ordinal };
      pkg.PhysicalColumns.push(column);
    }
    Object.assign(column, {
      COLUMN_TYPE: type === 'int' ? 'int(11)' : type, DATA_TYPE: type === 'int' ? 'int' : 'varchar',
      IS_NULLABLE: 'YES', COLUMN_DEFAULT: null, COLUMN_COMMENT: label, COLUMN_KEY: '', EXTRA: '',
    });
    if (!ddl.DDL.includes(`\`${fieldName}\``)) {
      const close = ddl.DDL.lastIndexOf('\n)');
      if (close < 0) throw new Error('无法定位系统设置建表结束位置');
      ddl.DDL = `${ddl.DDL.slice(0, close).replace(/,?\s*$/, '')},\n  \`${fieldName}\` ${type} NULL COMMENT '${label}'${ddl.DDL.slice(close)}`;
    }
  }
}

export function configureWeComLoginPackages(models, bindingSource, officialMetadata = null) {
  for (const [name, pkg] of models) {
    configureFields(pkg, name, officialMetadata);
    if (name === 'saas-engine') {
      const settings = pkg.DataSets.find(item => item.TableName.toLowerCase() === 'mci_system_setting');
      if (!settings || settings.ConflictPolicy !== 'InsertIfMissing') throw new Error('企业微信密钥模板必须保留租户既有值');
      if (!settings.Rows.some(item => item.ConfigKey === wecomSecretTemplate.ConfigKey)) {
        settings.Rows.push(structuredClone(wecomSecretTemplate));
      }
      const engine = pkg.SysApiEngines.find(item => item.ApiEngineKey === 'platform-external-login-binding');
      if (!engine || pkg.ResourcePolicies.ApiEngines[engine.ApiEngineKey]?.UpgradePolicy !== 'Managed') {
        throw new Error('缺少官方托管外部身份绑定引擎');
      }
      engine.ApiV8Code = bindingSource;
      engine.Version = externalBindingVersion(bindingSource);
      const bindingHistory = '2026-11-17 v1.2.0 增加企业微信 WeCom 固定供应商白名单；身份由可信协议证明，按 CorpId 与成员 userid 隔离，保留本人绑定、解绑与停用边界。';
      if (!String(engine.ChangeHistory || '').includes(bindingHistory)) {
        engine.ChangeHistory = `${bindingHistory}\n${engine.ChangeHistory || ''}`;
      }
    }
    const info = pkg.PackageInfo;
    info.ServerMinVersion = selectMonotonicPackageVersion(info.ServerMinVersion, '9.1.12');
    info.ClientMinVersion = selectMonotonicPackageVersion(info.ClientMinVersion, '9.1.12');
    info.RequiredPlatformCapabilities = [
      ...(info.RequiredPlatformCapabilities || []).filter(item => !String(item).startsWith('ApiEngine:platform-external-login-binding@')),
      ...(name === 'saas-engine' ? [`ApiEngine:platform-external-login-binding@${externalBindingVersion(bindingSource)}`] : []),
    ];
    for (const [property, rows] of [
      ['FieldCount', pkg.DiyFields], ['PhysicalColumnCount', pkg.PhysicalColumns],
      ['DDLCount', pkg.DDLStatements], ['ApiEngineCount', pkg.SysApiEngines], ['DataSetCount', pkg.DataSets],
    ]) info[property] = rows.length;
    info.DataRowCount = pkg.DataSets.reduce((total, item) => total + (item.Rows?.length || 0), 0);
  }
  return models;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const models = new Map(['sys-config', 'saas-engine'].map(name => [name,
    JSON.parse(fs.readFileSync(path.join(resourceRoot, `app.microi.${name}.json`), 'utf8'))]));
  configureWeComLoginPackages(models, fs.readFileSync(path.join(resourceRoot, 'platform-external-login-binding.js'), 'utf8'));
  for (const [name, pkg] of models) {
    const file = path.join(resourceRoot, `app.microi.${name}.json`);
    const content = JSON.stringify(pkg, null, 2) + '\n';
    if (process.argv.includes('--check')) {
      if (fs.readFileSync(file, 'utf8') !== content) throw new Error(`企业微信声明资源漂移：${name}`);
    } else fs.writeFileSync(file, content);
  }
  console.log('企业微信登录声明资源一致。');
}
