import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=n=>JSON.parse(readFileSync(new URL(n,import.meta.url),'utf8'));
test('CDN 托管包与已交付源码一致，保留后台权限边界', () => {
  const keys = ['mci-cdn-aliyun', 'mci-cdn-core', 'mci-cdn-manager', 'mci-cdn-chromium-redirect'];
  for (const name of ['system-observability-package-source.json', 'app.microi.sys-log.json']) {
    const model = read(name);
    for (const key of keys) {
      const [engine, duplicate] = model.SysApiEngines.filter(row => row.ApiEngineKey === key);
      assert.ok(engine && !duplicate, `${name}: ${key} must have one owner`);
      assert.equal(engine.ApiV8Code, readFileSync(new URL(`../PlatformService/engines/${key}.js`, import.meta.url), 'utf8'));
      assert.equal(model.ResourcePolicies.ApiEngines[key].UpgradePolicy, 'Managed');
      if (key !== 'mci-cdn-manager') assert.equal(Number(engine.StopHttp), 1);
    }
  }
});

test('系统日志安装包为流量历史查询及节点汇总携带可增量安装的索引', () => {
  const expected = {
    idx_mci_net_bucket_type_bytes: ['BucketStartUtc', 'DimensionType', 'TotalBytes'],
    idx_mci_net_gran_node_bucket: ['BucketMinutes', 'NodeId', 'BucketStartUtc', 'IsDeleted'],
    idx_mci_net_gran_type_bucket: ['BucketMinutes', 'DimensionType', 'BucketStartUtc'],
    idx_mci_net_tenant_bucket: ['ObservedOsClient', 'BucketStartUtc'],
    idx_mci_net_type_hash_bucket: ['DimensionType', 'DimensionKeyHash', 'BucketStartUtc'],
  };
  for (const name of ['system-observability-package-source.json', 'app.microi.sys-log.json']) {
    const pkg = read(name);
    const table = 'mci_network_traffic_rollup';
    const definitions = pkg.DDLStatements.filter(statement => statement.TableName === table);
    assert.equal(pkg.PackageInfo.DDLCount, pkg.DDLStatements.length);
    assert.match(definitions[0].DDL, /^CREATE TABLE IF NOT EXISTS /);
    const createPosition = pkg.DDLStatements.indexOf(definitions[0]);
    for (const [index, columns] of Object.entries(expected)) {
      const statement = `CREATE INDEX \`${index}\` ON \`${table}\` (${columns.map(column => `\`${column}\``).join(', ')});`;
      const matches = definitions.filter(definition => definition.DDL === statement);
      assert.equal(matches.length, 1, `${name}: ${index}`);
      assert.equal(matches[0].TableId, definitions[0].TableId);
      assert.ok(pkg.DDLStatements.indexOf(matches[0]) > createPosition);
    }
  }
});
test('CDN预警通知默认只含站内通道且不会覆盖租户收件人',()=>{const p=read('app.microi.message-notification.json'),set=p.DataSets.find(x=>x.Rows.some(r=>r.Key==='cdn_traffic_alert'));assert.equal(set.ConflictPolicy,'InsertIfMissing');assert.deepEqual(set.ConflictFields,['Key']);const row=set.Rows.find(x=>x.Key==='cdn_traffic_alert');assert.deepEqual(JSON.parse(row.Type),['平台内部']);assert.deepEqual(JSON.parse(row.Receivers),[]);assert.deepEqual(JSON.parse(row.ReceiversRoles),[]);assert.deepEqual(JSON.parse(row.ChannelApiEngineMap),{});assert.equal(row.IsEnable,1)});
test('商城包交付完整缓存修复，安装与详情入口共用实时来源',()=>{const p=read('app.microi.store.json');for(const [key,file] of [['get-microi-store-model','get-microi-store-model.js'],['import-microi-store-package','import-package.js']])assert.equal(p.SysApiEngines.find(x=>x.ApiEngineKey===key).ApiV8Code,readFileSync(new URL(file,import.meta.url),'utf8'))});
