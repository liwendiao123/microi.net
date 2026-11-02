import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 只更新模块引擎声明的两个字段及受管接口，不推进同步基线。
const root = path.dirname(fileURLToPath(import.meta.url));
const file = path.join(root, 'app.microi.module-engine.json');
const model = JSON.parse(fs.readFileSync(file, 'utf8'));
const descriptions = {
  TreeDragSortEnabled: '树形列表支持同级排序和跨父级拖动；普通列表及可编辑子表支持行排序，子表仅重排当前父记录的明细。',
  TreeDragSortField: '选择可编辑的数值字段，并配置为默认升序。排序按10递增，树形跨级移动同步父级和祖先链；只读统计报表不支持。'
};
for (const [name, description] of Object.entries(descriptions)) {
  const field = model.DiyFields.find(field => field.Name === name);
  if (!field) throw new Error(`模块字段缺失：${name}`);
  field.Description = description;
}
const engine = model.SysApiEngines.find(engine => engine.ApiEngineKey === 'mci-tree-drag-sort');
if (!engine) throw new Error('模块排序接口缺失');
engine.ApiV8Code = fs.readFileSync(path.join(root, 'mci-tree-drag-sort.js'), 'utf8').replace(/\r\n/g, '\n');
engine.Version = engine.ApiV8Code.match(/Version: (v[\d.]+)/)[1];
// Move 的数据库锁与快照比较提供并发保护；Snapshot 不应等待模块全局分布式锁。
engine.Lock = 0;
model.PackageInfo.Description = '模块字段权限与树形、普通列表拖动排序。快照使用无写锁读取，保存时校验版本；可编辑子表限定当前父记录，保留表单事件与事务回滚。拖动图标及普通列表入口需配套新版 PC 前端。';
fs.writeFileSync(file, `${JSON.stringify(model, null, 2)}\n`);
console.log('已更新模块引擎拖动排序资源，未修改同步基线。');
