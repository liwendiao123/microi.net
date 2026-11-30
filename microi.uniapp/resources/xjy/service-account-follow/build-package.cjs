const fs = require('node:fs')
const path = require('node:path')

const definitions = [
  ['846662fb-7593-45de-b168-ad1406eebcf1', 'xjy-service-account-followers', '集福鲤服务号粉丝同步与核验', true, 'v1.0.4'],
  ['5c8a5601-5b67-4745-a994-0c397f1a184a', 'xjy-service-account-follow-status', '集福鲤首页服务号关注核验', false, 'v1.0.0']
]

function buildPackage() {
  const engines = definitions.map(([id, key, name, internal, version]) => ({
    Id: id, ApiEngineKey: key, ApiName: name, Category: '集福鲤小程序', Version: version,
    ApiAddress: `/apiengine/${key}`, IsEnable: 1, IsDeleted: 0, StopHttp: Number(internal),
    // 不记录一次性登录码。只有首页门面开放给持有效会话的用户。
    AllowAnonymous: 0, ApiRole: internal ? '[]' : '["$authenticated"]', EnableLog: 0, LogParam: 0, LogResult: 0,
    ApiV8Code: fs.readFileSync(path.join(__dirname, '../../../src/tenants/xjy/api-engines', `${key}.js`), 'utf8')
  }))
  return {
    PackageInfo: { Name: '集福鲤服务号关注核验', AppId: 'xjy-service-account-follow', AppKey: 'xjy-service-account-follow',
      Version: 'v1.0.2', OsClient: 'xjy', ApiEngineCount: engines.length, JobCount: 1 },
    SysApiEngines: engines,
    ScheduleJobs: [{ JobName: 'xjy-service-account-followers-sync', JobType: '1', ApiEngineKey: engines[0].ApiEngineKey,
      CronExpression: '0 * * * * ?', TimeZoneId: 'UTC', JobParam: '{}',
      JobDesc: '分页同步集福鲤服务号粉丝身份。同步完成后按引擎设定间隔重新开始。' }],
    ResourcePolicies: { SchemaVersion: 1, ApiEngines: Object.fromEntries(engines.map(({ ApiEngineKey }) =>
      [ApiEngineKey, { UpgradePolicy: 'Managed', Ownership: 'Application' }])) }
  }
}

if (require.main === module) process.stdout.write(`${JSON.stringify(buildPackage(), null, 2)}\n`)
module.exports = { buildPackage }
