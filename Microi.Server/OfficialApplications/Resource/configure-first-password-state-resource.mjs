import { readFileSync } from 'node:fs';
import { compareSemanticVersions } from './application-store-replica-sync.mjs';

const receiptName = 'mci_password_change_receipt';
const stateNames = ['PwdRevision', 'PwdChangeRequired'];
const receiptFields = ['Id', 'RequestId', 'UserId', 'ChallengeHash', 'RequestDigest', 'CompletedAt', 'NewRevision'];
const legacyEvent = "if(V8.Form.Pwd){\n  //密码加密\n  var decodePwd = '';\n  try{\n    //尝试解密\n    decodePwd = V8.EncryptHelper.DESDecode(V8.Form.Pwd);\n  }catch(e){\n    //如果解密失败，就是明文\n    decodePwd = V8.Form.Pwd;\n  }\n  //DES加密\n  V8.Form.Pwd = V8.EncryptHelper.DESEncode(decodePwd);\n}";
const canonicalEvent = readFileSync(new URL('sys_user.SubmitBeforeServerV8.js', import.meta.url), 'utf8');
const previousManagedEvent = canonicalEvent.replace('Version: v1.0.2', 'Version: v1.0.0')
  .replace("if (V8.FormSubmitAction === 'Delete') {\n    return { Code: 1 };\n}\n", '');

// 凭据状态必须成对安装。只读取经标准导出核验的母版结构，不补标存量账号，
// 不把官方母版账号/回执数据放入应用包，也不覆盖未知的租户业务提交事件。
export function configureFirstPasswordStatePackage(model, mother) {
  if (!['系统账号', 'SaaS引擎'].includes(model?.PackageInfo?.Name)) throw new Error('FirstPasswordStateOwnerMismatch');
  const getTable = (p, name) => p.DiyTables?.find(t => String(t.Name).toLowerCase() === name);
  const sourceUser = getTable(mother, 'sys_user'), sourceReceipt = getTable(mother, receiptName);
  const targetUser = getTable(model, 'sys_user');
  if (!sourceUser || !sourceReceipt || !targetUser) throw new Error('FirstPasswordStateMotherIncomplete');
  const sourceState = stateNames.map(name => mother.DiyFields.filter(f => f.TableId === sourceUser.Id && f.Name === name));
  if (sourceState.some(rows => rows.length !== 1)) throw new Error('FirstPasswordStatePairRequired');
  for (const rows of sourceState) {
    const f = rows[0];
    if (f.Type !== 'int' || f.Visible !== 0 || f.AppVisible !== 0 || f.Readonly !== 1 || (f.DefaultValue != null && f.DefaultValue !== ''))
      throw new Error('FirstPasswordStateHiddenNullableContractRequired');
  }
  const sourceColumns = mother.PhysicalColumns.filter(c => String(c.TABLE_NAME).toLowerCase() === 'sys_user' && stateNames.includes(c.COLUMN_NAME));
  if (sourceColumns.length !== 2 || sourceColumns.some(c => c.DATA_TYPE !== 'int' || c.IS_NULLABLE !== 'YES'
      || (c.COLUMN_DEFAULT !== null && !(c.COLUMN_NAME === 'PwdChangeRequired' && String(c.COLUMN_DEFAULT) === '0'))))
    throw new Error('FirstPasswordStatePhysicalPairRequired');
  const receiptMeta = mother.DiyFields.filter(f => f.TableId === sourceReceipt.Id);
  if (receiptFields.some(name => receiptMeta.filter(f => f.Name === name).length !== 1)) throw new Error('FirstPasswordReceiptFieldsRequired');
  const receiptDdls = mother.DDLStatements.filter(d => String(d.TableName).toLowerCase() === receiptName);
  if (!receiptDdls.some(d => /CREATE\s+UNIQUE\s+INDEX[^\n]+\(\s*`RequestId`\s*\)/i.test(d.DDL)))
    throw new Error('FirstPasswordReceiptUniqueRequestRequired');
  if (sourceUser.SubmitBeforeServerV8 !== canonicalEvent) throw new Error('FirstPasswordStateMotherEventDrift');
  if (![legacyEvent, previousManagedEvent, canonicalEvent.replace('Version: v1.0.2', 'Version: v1.0.1'), canonicalEvent]
    .some(event => event.trimEnd() === targetUser.SubmitBeforeServerV8?.trimEnd()))
    throw new Error('FirstPasswordStateEventRequiresReview');
  const output = structuredClone(model);
  const target = getTable(output, 'sys_user'); target.SubmitBeforeServerV8 = canonicalEvent;
  for (const rows of sourceState) {
    const field = {...structuredClone(rows[0]), TableId: target.Id, TableName: target.Name};
    const matches = output.DiyFields.filter(f => f.TableId === target.Id && f.Name === field.Name);
    if (matches.length > 1) throw new Error('FirstPasswordStateDuplicateField');
    if (matches.length) Object.assign(matches[0], field); else output.DiyFields.push(field);
  }
  for (const c of sourceColumns) {
    const matches = output.PhysicalColumns.filter(x => String(x.TABLE_NAME).toLowerCase() === 'sys_user' && x.COLUMN_NAME === c.COLUMN_NAME);
    if (matches.length > 1) throw new Error('FirstPasswordStateDuplicateColumn');
    if (matches.length) Object.assign(matches[0], structuredClone(c)); else output.PhysicalColumns.push(structuredClone(c));
  }
  const userDdl = output.DDLStatements.find(d => String(d.TableName).toLowerCase() === 'sys_user' && /^CREATE TABLE/i.test(d.DDL));
  if (!userDdl || !/\n\) ENGINE=/.test(userDdl.DDL)) throw new Error('FirstPasswordStateUserDdlMissing');
  for (const name of stateNames) if (!userDdl.DDL.includes('`' + name + '`'))
    userDdl.DDL = userDdl.DDL.replace(/\n\) ENGINE=/, ',\n  `' + name + '` int NULL' + (name === 'PwdChangeRequired' ? ' DEFAULT 0' : '') + '\n) ENGINE=');
  const upsert = (list, incoming, key) => {
    for (const value of incoming) {const matches = list.filter(x => key(x) === key(value));if(matches.length > 1) throw new Error('FirstPasswordReceiptDuplicate');if(matches.length) Object.assign(matches[0], structuredClone(value));else list.push(structuredClone(value));}
  };
  upsert(output.DiyTables, [sourceReceipt], x => String(x.Name).toLowerCase());
  upsert(output.DiyFields, receiptMeta, x => x.TableId + ':' + x.Name);
  upsert(output.PhysicalColumns, mother.PhysicalColumns.filter(c => String(c.TABLE_NAME).toLowerCase() === receiptName), x => String(x.TABLE_NAME).toLowerCase() + ':' + x.COLUMN_NAME);
  upsert(output.DDLStatements, receiptDdls, x => String(x.TableName).toLowerCase() + ':' + (/^CREATE TABLE/i.test(x.DDL) ? 'table' : x.DDL));
  // 两包只交付同一结构；首次改密 Managed ApiEngine 仍独归系统账号包。
  const info = output.PackageInfo;
  info.FieldCount = output.DiyFields.length; info.TableCount = output.DiyTables.length;
  info.PhysicalColumnCount = output.PhysicalColumns.length; info.DDLCount = output.DDLStatements.length;
  info.RequiredPlatformCapabilities = [...new Set([...(info.RequiredPlatformCapabilities || []), 'ServerFeature:FirstPasswordChangeStateV1', 'V8.Method.PrepareSysUserFormPassword'])];
  if (compareSemanticVersions(info.ServerMinVersion || '0.0.0', '9.0.5') < 0) info.ServerMinVersion = '9.0.5';
  if (compareSemanticVersions(info.ClientMinVersion || '0.0.0', '9.0.5') < 0) info.ClientMinVersion = '9.0.5';
  return output;
}
