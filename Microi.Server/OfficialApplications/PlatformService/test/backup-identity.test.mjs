import assert from 'node:assert/strict'
import test from 'node:test'
import { describeBackup } from '../src/backupIdentity.mjs'

const runtime = { OsClient: 'main', OsClientType: 'Product', OsClientNetwork: 'Internal' }
const catalog = [
  { OsClient: 'alpha', Name: '甲厂' }, { OsClient: 'beta', Name: '乙厂' },
  { OsClient: 'alpha_qa-1.2', Name: '试制车间' }
]
const original = { RuntimeOsClientType: 'Product', RuntimeOsClientNetwork: 'Internal' }
const line = message => `[2026-08-08 04:00:00] ${message}`
const tenant = (osClient, name = '') => ({ osClient, name })
const row = (name, tenants, truncated = false) => ({ name, tenants, truncated })

test('按导出日志逐库展示，共用数据库的租户合并，开始和结束只计一次', () => {
  const Log = [
    line('开始备份 生产 数据库 [ALPHA,beta]（1/2）。'),
    line('完成 生产 数据库 [ALPHA,beta]：12 张表，690 行。'),
    line('开始备份 生产 数据库 [alpha_qa-1.2]（2/2）。'),
    line('完成 生产 数据库 [alpha_qa-1.2]：18 张表，230 行。')
  ].join('\r\n')
  const actual = describeBackup({ ...original, TotalDatabases: 2, CurrentDatabase: '', Log }, catalog, runtime)
  assert.deepEqual(actual, {
    databases: [
      row('生产 数据库', [tenant('ALPHA', '甲厂'), tenant('beta', '乙厂')]),
      row('生产 数据库', [tenant('alpha_qa-1.2', '试制车间')])
    ], selected: [], incomplete: false
  })
})

test('运行中读取实际库，选定但没执行的租户只出现在计划范围', () => {
  const target = { ...original, SelectedOsClients: '["alpha","beta","BETA"]', TotalDatabases: 2 }
  const running = describeBackup({ ...target, Status: 'Running', CurrentDatabase: 'app-01 [alpha]' }, catalog, runtime)
  assert.deepEqual(running.databases, [row('app-01', [tenant('alpha', '甲厂')])])
  assert.deepEqual(running.selected, [tenant('alpha', '甲厂'), tenant('beta', '乙厂')])
  assert.equal(running.incomplete, true)
  const pending = describeBackup({ ...target, Status: 'Queued', SelectedOsClients: ['alpha'] }, catalog, runtime)
  assert.deepEqual(pending.databases, [])
  assert.deepEqual(pending.selected, [tenant('alpha', '甲厂')])
  const uploading = describeBackup({ ...target, CurrentDatabase: '正在校验并上传 HDFS 私有桶' }, catalog, runtime)
  assert.deepEqual(uploading.databases, [])
})

test('日志截断后保留已知数据库和最多五个已知租户，不补猜其他租户', () => {
  const Log = '[较早日志已截断]\n' + line('完成 shared [alpha,beta,c,d,e,...]：30 张表，5 行。')
  const actual = describeBackup({ ...original, Log, TotalDatabases: 1 }, catalog, runtime)
  assert.deepEqual(actual.databases, [row('shared', [
    tenant('alpha', '甲厂'), tenant('beta', '乙厂'), tenant('c'), tenant('d'), tenant('e')
  ], true)])
  assert.equal(actual.incomplete, true)
  assert.equal(describeBackup({ ...original, Log: line('完成 a [alpha,...]：1 张表，1 行。') }, catalog, runtime).incomplete, true)
  assert.equal(describeBackup({ ...original, Log: '[较早日志已截断]\n' + line('完成 b [beta]：1 张表，1 行。') }, catalog, runtime).incomplete, true)
})

test('同名租户在其它网络或环境时不关联，缺少环境信息的旧记录仍展示原有库和 OsClient', () => {
  const record = { Log: line('完成 old_db [alpha]：7 张表，8 行。'), SelectedOsClients: ['alpha'] }
  for (const scope of [{}, { ...original, RuntimeOsClientNetwork: 'External' }, { ...original, RuntimeOsClientType: 'Test' }]) {
    const result = describeBackup({ ...record, ...scope }, catalog, runtime)
    assert.deepEqual(result.databases, [row('old_db', [tenant('alpha')])])
    assert.deepEqual(result.selected, [tenant('alpha')])
  }
  const wrongCatalog = [{ OsClient: 'alpha', Name: '另一环境', OsClientNetwork: 'External' }]
  assert.equal(describeBackup({ ...original, ...record }, wrongCatalog, runtime).selected[0].name, '')
})

test('解析失败记录仅返回可验证身份，不暴露连接、凭据、路径或异常正文', () => {
  const record = { ...original, Log: [
    line('db_v1 [alpha] 备份失败：导出失败 Server=private;Password=hidden'),
    line('开始备份 Server=private;Password=hidden [beta]（1/2）。'),
    line('完成 /var/lib/mysql [alpha]：1 张表，2 行。'),
    line('完成 archive [<script>]：1 张表，2 行。'),
    line('忽略 开始备份 fake [alpha]（1/1）。'),
    '未署时 完成 fake [alpha]：1 张表，2 行。'
  ].join('\n'), SelectedOsClients: '["bad/key", "beta", 123]', CurrentDatabase: 'Server=private;Database=hidden [alpha]' }
  const result = describeBackup(record, [...catalog, { OsClient: 'fake', DbConn: 'Password=hidden' }], runtime)
  assert.deepEqual(result.databases, [row('db_v1', [tenant('alpha', '甲厂')])])
  assert.deepEqual(result.selected, [tenant('beta', '乙厂')])
  assert.doesNotMatch(JSON.stringify(result), /private|hidden|script|fake/)
})

test('缺失或损坏的历史记录不抛错，也不将当前目录当成历史实际备份', () => {
  for (const record of [null, {}, { Log: {}, SelectedOsClients: 'not-json', CurrentDatabase: true }, { Log: line('全部 1 个数据库备份成功。') }]) {
    assert.deepEqual(describeBackup(record, catalog, runtime), { databases: [], selected: [], incomplete: true })
  }
})
