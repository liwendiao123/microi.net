import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const accountPackageFile = 'app.microi.sys_user.json';

function accountMenu(model) {
  const matches = model.SysMenus.filter(menu => menu.Url === '/mic-sys-user');
  assert.equal(matches.length, 1, '系统帐号责任包与母版都应只包含一个系统帐号菜单');
  return matches[0];
}

/** 只同步包内已有按钮的位置。脚本、权限、排序及母版私有按钮均由各自的资源单独维护。 */
export function syncAccountButtonPositions(model, mother) {
  const menu = accountMenu(model);
  const original = accountMenu(mother);
  assert.equal(original.Id, menu.Id, '系统帐号母版菜单身份不一致');
  const packaged = JSON.parse(menu.MoreBtns);
  const authoritative = JSON.parse(original.MoreBtns);
  const ids = new Set();
  const changes = [];
  for (const button of packaged) {
    assert.ok(button.Id && !ids.has(button.Id), '包内行按钮必须具有唯一稳定 Id');
    ids.add(button.Id);
    const matches = authoritative.filter(row => row.Id === button.Id);
    assert.equal(matches.length, 1, `母版行按钮身份缺失或重复：${button.Id}`);
    const value = matches[0].ShowRow;
    assert.ok([true, false, 1, 0, undefined, null].includes(value), `母版 ShowRow 无效：${button.Id}`);
    const inline = value === true || value === 1;
    if ((button.ShowRow === true || button.ShowRow === 1) === inline
        && [true, false, 1, 0, undefined, null].includes(button.ShowRow)) continue;
    button.ShowRow = inline ? 1 : 0;
    changes.push(button.Id);
  }
  if (changes.length) menu.MoreBtns = JSON.stringify(packaged);
  return changes;
}

export async function verifyAccountButtonPositions(content, exportMother) {
  const model = JSON.parse(content);
  const menu = accountMenu(model);
  const changes = syncAccountButtonPositions(model, await exportMother({ MenuIds: [menu.Id] }));
  if (changes.length) throw new Error(`系统帐号包的 ShowRow 与官方菜单有 ${changes.length} 项差异。运行 official-account-button-positions.mjs --write 并复核应用版本及更新日志。`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { exportOfficialPackageViaConfiguredMcp } = await import('./mcp-resource-publisher.mjs');
  const file = new URL(`./${accountPackageFile}`, import.meta.url);
  const content = await fs.readFile(file, 'utf8');
  if (process.argv.includes('--write')) {
    const model = JSON.parse(content);
    const mother = await exportOfficialPackageViaConfiguredMcp({ MenuIds: [accountMenu(model).Id] });
    const changes = syncAccountButtonPositions(model, mother);
    if (changes.length) {
      assert.equal(await fs.readFile(file, 'utf8'), content, '本地系统帐号包已被其它任务修改');
      await fs.writeFile(file, `${JSON.stringify(model, null, 2)}\n`);
    }
    console.log(`系统帐号包已同步 ${changes.length} 项行按钮位置`);
  } else {
    await verifyAccountButtonPositions(content, exportOfficialPackageViaConfiguredMcp);
    console.log('系统帐号包行按钮位置与官方母版一致');
  }
}
