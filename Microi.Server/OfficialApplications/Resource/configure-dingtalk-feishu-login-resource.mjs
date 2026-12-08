import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  exportOfficialPackageViaConfiguredMcp,
  publishResourcesViaConfiguredMcp,
  readResourcesViaConfiguredMcp,
} from './mcp-resource-publisher.mjs';
import { comparePackageVersions } from './package-version-monotonic.mjs';

const directory = path.dirname(fileURLToPath(import.meta.url));
const bindingKey = 'platform-external-login-binding';
const releaseTitle = '钉钉与飞书授权登录';
const fieldNames = ['DingTalkLoginEnabled', 'DingTalkAppKey', 'FeishuLoginEnabled', 'FeishuAppId',
  'DisableLoginDingTalk', 'DisableLoginFeishu'];
const resourceNames = ['app.microi.sys-config.json', 'app.microi.saas-engine.json'];
const settingTemplates = [
  ['f5b3a35c-8901-44ec-8c36-49f2246502a8', 'DingTalk', '钉钉企业应用 AppSecret', 326],
  ['4a86ee79-e730-42c9-9681-230e8dfeb83a', 'Feishu', '飞书自建应用 App Secret', 327],
];
const digest = value => createHash('sha256').update(value).digest('hex');
const isSysConfig = name => String(name).toLowerCase() === 'sys_config';
const createSysConfig = pkg => pkg.DDLStatements.find(row => isSysConfig(row.TableName) && /^CREATE TABLE/i.test(row.DDL));
const columnLine = name => new RegExp('^\\s*`' + name + '`[^\\r\\n]*', 'm');

function one(rows, description) {
  if (rows.length !== 1) throw new Error(`需要唯一的${description}，实际 ${rows.length} 条`);
  return rows[0];
}

export function projectLoginColumns(model, mother) {
  const ddl = createSysConfig(model);
  const motherDdl = createSysConfig(mother);
  if (!ddl || !motherDdl) throw new Error('系统设置缺少建表声明');
  let ordinal = Math.max(0, ...model.PhysicalColumns.filter(row => isSysConfig(row.TABLE_NAME))
    .map(row => Number(row.ORDINAL_POSITION) || 0));
  for (const name of fieldNames) {
    const source = one(mother.PhysicalColumns.filter(row => isSysConfig(row.TABLE_NAME) && row.COLUMN_NAME === name), `物理列 ${name}`);
    const isSwitch = !['DingTalkAppKey', 'FeishuAppId'].includes(name);
    if (source.DATA_TYPE !== (isSwitch ? 'int' : 'varchar') || source.IS_NULLABLE !== 'YES'
        || (source.COLUMN_DEFAULT != null && (!isSwitch || String(source.COLUMN_DEFAULT) !== '0'))) {
      throw new Error(`配置列类型或默认值不符：${name}`);
    }
    const previous = model.PhysicalColumns.filter(row => isSysConfig(row.TABLE_NAME) && row.COLUMN_NAME === name);
    if (previous.length > 1) throw new Error(`候选配置列重复：${name}`);
    if (previous.length === 0) {
      model.PhysicalColumns.push({ ...source, ORDINAL_POSITION: ++ordinal });
    }
    // 只合入本次六列，保留同表的其它列、索引和并行修改。
    const line = motherDdl.DDL.match(columnLine(name))?.[0].trim();
    if (!line) throw new Error(`缺少官方母版 DDL：${name}`);
    if (!columnLine(name).test(ddl.DDL)) {
      const opening = ddl.DDL.indexOf('(\n');
      if (opening < 0) throw new Error('无法定位系统设置建表开始位置');
      ddl.DDL = ddl.DDL.slice(0, opening + 2) + '  ' + line.replace(/,?$/, ',') + '\n' + ddl.DDL.slice(opening + 2);
    }
  }
  model.PackageInfo.PhysicalColumnCount = model.PhysicalColumns.length;
}

export function reconcileDingTalkFeishuLogin(original, mother, releaseTime) {
  const model = structuredClone(original);
  const table = one(model.DiyTables.filter(row => isSysConfig(row.Name)), '候选系统设置表');
  const sourceTable = one(mother.DiyTables.filter(row => isSysConfig(row.Name)), '母版系统设置表');
  const appId = model.PackageInfo.AppId;
  if (!['app.microi.sys-config', 'app.microi.saas-engine'].includes(appId)) throw new Error('非登录责任应用');
  projectLoginColumns(model, mother);

  for (const name of fieldNames) {
    const field = one(mother.DiyFields.filter(row => row.TableId === sourceTable.Id && row.Name === name), `母版字段 ${name}`);
    const isAppId = ['DingTalkAppKey', 'FeishuAppId'].includes(name);
    if (field.Type !== (isAppId ? 'varchar(128)' : 'int') || field.Component !== (isAppId ? 'Text' : 'Switch')
        || Number(field.Visible) !== 1 || Number(field.AppVisible) !== 1 || !field.Tab
        || (isAppId ? !!field.DefaultValue : String(field.DefaultValue) !== '0')) {
      throw new Error(`公开字段定义不符：${name}`);
    }
    const matching = model.DiyFields.filter(row => row.TableId === table.Id && row.Name === name);
    if (matching.length > 1 || (matching[0] && matching[0].Id !== field.Id)) throw new Error(`候选字段身份冲突：${name}`);
    // SaaS 空库与独立设置应用既有登录区块的排序不同，沿各自的企业微信入口放置。
    const wecom = model.DiyFields.find(row => row.TableId === table.Id && row.Name === 'DisableLoginWeCom');
    const sort = name.startsWith('DisableLogin') && wecom
      ? Number(wecom.Sort) + (name === 'DisableLoginDingTalk' ? 1 : 2) * (appId === 'app.microi.saas-engine' ? 1 : 10)
      : field.Sort;
    const projected = {
      Id: field.Id, CreateTime: field.CreateTime, TableId: table.Id, TableName: table.Name,
      Name: name, Label: field.Label, Description: field.Description, Type: field.Type, Component: field.Component,
      Tab: field.Tab, Sort: sort, Visible: 1, AppVisible: 1, NotEmpty: 0, Readonly: 0, Encrypt: 0, TableWidth: 200,
      ...(isAppId ? {} : { DefaultValue: '0' }),
    };
    if (matching[0]) Object.assign(matching[0], projected);
    else model.DiyFields.push(projected);
  }

  if (appId === 'app.microi.saas-engine') {
    const settings = one(model.DataSets.filter(row => String(row.TableName).toLowerCase() === 'mci_system_setting'), '私密设置模板集');
    if (settings.ConflictPolicy !== 'InsertIfMissing') throw new Error('密钥模板必须保留目标租户配置');
    for (const [id, provider, description, sort] of settingTemplates) {
      const configKey = `Login.${provider}.ClientSecret`;
      const existing = settings.Rows.filter(row => row.ConfigKey.toLowerCase() === configKey.toLowerCase());
      if (existing.length > 1 || (existing[0] && (existing[0].ConfigValue || existing[0].SecretCipher
          || Number(existing[0].IsEnabled) !== 0 || Number(existing[0].IsPublic) !== 0 || Number(existing[0].IsSecret) !== 1))) {
        throw new Error(`候选包携带了非空或非私密密钥模板：${configKey}`);
      }
      if (existing.length === 0) {
        settings.Rows.push({
          Id: id, CreateTime: releaseTime, IsDeleted: 0, ConfigKey: configKey, ConfigValue: '',
          ValueType: 'String', Category: '安全与服务接入', Description: `${description}，填写本租户的真实凭据后启用。`,
          IsPublic: 0, IsSecret: 1, IsEnabled: 0, Sort: sort, ValueSource: 'OfficialDefault',
        });
      }
    }

    const engine = one(model.SysApiEngines.filter(row => row.ApiEngineKey === bindingKey), '受管绑定接口');
    const source = one(mother.SysApiEngines.filter(row => row.ApiEngineKey === bindingKey), '母版绑定接口');
    if (model.ResourcePolicies.ApiEngines[bindingKey]?.UpgradePolicy !== 'Managed'
        || Number(source.StopHttp) !== 1 || Number(source.AllowAnonymous) !== 0 || Number(source.Lock) !== 1
        || comparePackageVersions(source.Version, 'v1.2.1') < 0
        || !source.ApiV8Code.includes("'Microi', 'DingTalk', 'Feishu'")) {
      throw new Error('绑定接口版本、供应商目录或安全元数据未通过');
    }
    if (comparePackageVersions(engine.Version, source.Version) > 0) throw new Error('候选绑定接口比母版更新');
    if (engine.ApiV8Code !== source.ApiV8Code || engine.Version !== source.Version) {
      engine.ApiV8Code = source.ApiV8Code;
      engine.Version = source.Version;
      engine.ChangeHistory = `${releaseTime.slice(0, 10)} ${source.Version} 钉钉与飞书固定外部身份绑定。\n${engine.ChangeHistory || ''}`;
    }
    model.PackageInfo.RequiredPlatformCapabilities = [
      ...(model.PackageInfo.RequiredPlatformCapabilities || []).filter(value => !value.startsWith(`ApiEngine:${bindingKey}@`)),
      `ApiEngine:${bindingKey}@${engine.Version}`,
    ];
  }

  model.PackageInfo.FieldCount = model.DiyFields.length;
  model.PackageInfo.DataRowCount = model.DataSets.reduce((total, row) => total + (row.Rows?.length || 0), 0);
  return { model, changed: JSON.stringify(model) !== JSON.stringify(original) };
}

function nextPackageVersion(previous) {
  const parts = /^v(\d+)\.(\d+)\.(\d+)$/.exec(previous);
  if (!parts) throw new Error(`应用版本无效：${previous}`);
  return `v${parts[1]}.${parts[2]}.${Number(parts[3]) + 1}`;
}

function addReleaseInfo(model, releaseTime) {
  const version = nextPackageVersion(model.PackageInfo.Version);
  const content = '增加应用标识、登录开关和入口显隐设置。配套新版前后端后，由用户先绑定本人账号，再通过钉钉或飞书登录。';
  const info = model.PackageInfo;
  info.Version = version;
  info.ChangeLog = { Version: version, Title: releaseTitle, ChangeType: 'Feature', Content: content, ReleaseTime: releaseTime };
  if (Array.isArray(info.ChangeHistory)) {
    info.ChangeHistory.unshift({ Version: version, Date: releaseTime.slice(0, 10), Description: content });
  } else {
    info.ChangeHistory = `${releaseTime.slice(0, 10)} ${version} ${content}\n${info.ChangeHistory || ''}`;
  }
}

async function main() {
  const options = { startDirectory: path.resolve(directory, '../../..'), mcpName: 'microi_itdos_api_microi_net' };
  const releaseTime = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'medium',
  }).format(new Date());
  const [mother, { resources }] = await Promise.all([
    exportOfficialPackageViaConfiguredMcp({
      TableIds: ['c8570fa6-c10f-4014-8cb4-4b046e7ba69c'], ApiEngineKeys: [bindingKey],
    }, options),
    readResourcesViaConfiguredMcp(resourceNames, options),
  ]);
  const binding = one(mother.SysApiEngines.filter(row => row.ApiEngineKey === bindingKey), '母版绑定接口');
  const source = fs.readFileSync(path.join(directory, `${bindingKey}.js`), 'utf8');
  if (digest(source) !== digest(binding.ApiV8Code)) throw new Error('本地绑定正文与官方母版不同，先核验 MCP 回读');
  const candidates = resourceNames.map(name => {
    const remote = resources.get(name);
    if (remote.Source !== 'sys_microistore.PackageHdfsPath' || digest(remote.Content) !== remote.Sha256) {
      throw new Error(`远端商城包指针或摘要不符：${name}`);
    }
    const original = JSON.parse(remote.Content);
    const { model, changed } = reconcileDingTalkFeishuLogin(original, mother, releaseTime);
    if (changed) addReleaseInfo(model, releaseTime);
    return { name, original, model, changed, expectedRemoteSha256: remote.Sha256,
      content: changed ? JSON.stringify(model, null, 2) + '\n' : remote.Content };
  });

  const publish = process.argv.includes('--publish');
  if (publish) {
    const changes = candidates.filter(item => item.changed);
    if (changes.length) await publishResourcesViaConfiguredMcp(changes, options);
    const { resources: verified } = await readResourcesViaConfiguredMcp(resourceNames, options);
    for (const item of candidates) {
      const actual = verified.get(item.name);
      if (actual.Source !== 'sys_microistore.PackageHdfsPath'
          || actual.Content !== item.content || actual.Sha256 !== digest(item.content)
          || reconcileDingTalkFeishuLogin(JSON.parse(actual.Content), mother, releaseTime).changed) {
        throw new Error(`正式分发包正文或幂等回读失败：${item.name}`);
      }
    }
  }

  if (process.argv.includes('--write-local')) {
    for (const { name, model: published } of candidates) {
      const file = path.join(directory, name);
      const before = fs.readFileSync(file, 'utf8');
      const { model, changed } = reconcileDingTalkFeishuLogin(JSON.parse(before), mother,
        published.PackageInfo.ChangeLog?.ReleaseTime || releaseTime);
      // 当前本地包可能还包含其它任务的修改，只合并本功能。已发布版本以不同正文的远端包为准。
      const alignVersion = publish && published.PackageInfo.ChangeLog?.Title === releaseTitle
        && nextPackageVersion(model.PackageInfo.Version) === published.PackageInfo.Version;
      if (alignVersion) {
        addReleaseInfo(model, published.PackageInfo.ChangeLog.ReleaseTime);
      }
      if (changed || alignVersion) fs.writeFileSync(file, JSON.stringify(model, null, 2) + '\n');
    }
  }
  console.log(JSON.stringify(candidates.map(item => ({
    name: item.name, published: publish, changed: item.changed, version: item.model.PackageInfo.Version,
    bytes: Buffer.byteLength(item.content), sha256: digest(item.content),
  })), null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
