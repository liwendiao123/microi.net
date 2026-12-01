import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {configureFirstPasswordStatePackage} from './configure-first-password-state-resource.mjs';
import {validateOfficialPackageInstallContracts} from './resource-sync-core.mjs';

test('account deletion skips password preparation, while insert and update keep the trusted atom', () => {
  const source = fs.readFileSync(new URL('sys_user.SubmitBeforeServerV8.js', import.meta.url), 'utf8');
  const run = new Function('V8', source);
  const rejected = { Code: 0, Msg: 'Trusted password preparation rejected the write.' };
  const Method = { PrepareSysUserFormPassword: () => rejected };
  assert.equal(run({ FormSubmitAction: 'Delete', Method: {} }).Code, 1);
  for (const FormSubmitAction of ['Insert', 'Update']) {
    assert.equal(run({ FormSubmitAction, Method }), rejected);
    assert.equal(run({ FormSubmitAction, Method: {} }).Code, 0);
  }
});

test('shipped credentials, protected receipt and trusted event form one complete installation',()=>{
  for(const name of ['sys_user','saas-engine']) {
    const p=JSON.parse(fs.readFileSync(new URL(`app.microi.${name}.json`,import.meta.url),'utf8'));
    const user=p.DiyTables.find(t=>t.Name.toLowerCase()==='sys_user');
    for(const n of ['PwdRevision','PwdChangeRequired']) {
      const rows=p.DiyFields.filter(f=>f.TableId===user.Id&&f.Name===n);assert.equal(rows.length,1,`${name} missing ${n}`);
      assert.equal(rows[0].Visible,0);assert.equal(rows[0].AppVisible,0);assert.equal(rows[0].Readonly,1);
      const col=p.PhysicalColumns.filter(c=>c.TABLE_NAME.toLowerCase()==='sys_user'&&c.COLUMN_NAME===n);assert.equal(col.length,1);assert.equal(col[0].IS_NULLABLE,'YES');assert.ok(col[0].COLUMN_DEFAULT===null || (n==='PwdChangeRequired' && String(col[0].COLUMN_DEFAULT)==='0'));
    }
    assert.match(user.SubmitBeforeServerV8,/PrepareSysUserFormPassword/);assert.doesNotMatch(user.SubmitBeforeServerV8,/DESDecode|DESEncode/);
    const receipt=p.DiyTables.filter(t=>t.Name.toLowerCase()==='mci_password_change_receipt');assert.equal(receipt.length,1);
    assert.ok(p.DDLStatements.some(d=>d.TableName.toLowerCase()==='mci_password_change_receipt'&&/CREATE\s+UNIQUE\s+INDEX[^\n]+\(\s*`RequestId`\s*\)/i.test(d.DDL)));
    assert.equal((p.DataSets||[]).filter(d=>['sys_user','mci_password_change_receipt'].includes(String(d.TableName).toLowerCase())&&(d.Rows||[]).length>0).length,0);
    assert.deepEqual(configureFirstPasswordStatePackage(p,p),p);
  }
});

test('the password display button remains metadata-only in both account packages', () => {
  for (const name of ['app.microi.sys_user.json', 'app.microi.saas-engine.json']) {
    const model = JSON.parse(fs.readFileSync(new URL(name, import.meta.url), 'utf8'));
    const button = model.DiyFields.find(field => field.TableName === 'sys_user' && field.Name === 'BtnDisplayPwd');
    assert.equal(button.Component, 'Button');
    assert.equal(button.Type, '');
    assert.doesNotThrow(() => validateOfficialPackageInstallContracts(name, JSON.stringify(model)));
    const field = { ...button, Type: 'varchar(50)' };
    assert.throws(() => validateOfficialPackageInstallContracts(name, JSON.stringify({
      ...model, DiyFields: [...model.DiyFields.filter(row => row.Id !== button.Id), field]
    })), /BtnDisplayPwd.*按钮元数据/);
    assert.throws(() => validateOfficialPackageInstallContracts(name, JSON.stringify({
      ...model, PhysicalColumns: [...model.PhysicalColumns, { TABLE_NAME: 'sys_user', COLUMN_NAME: 'BtnDisplayPwd' }]
    })), /BtnDisplayPwd.*按钮元数据/);
    assert.throws(() => validateOfficialPackageInstallContracts(name, JSON.stringify({
      ...model, DDLStatements: [...model.DDLStatements, { TableName: 'sys_user', DDL: 'ALTER TABLE sys_user ADD `BtnDisplayPwd` varchar(50)' }]
    })), /BtnDisplayPwd.*按钮元数据/);
  }
});
