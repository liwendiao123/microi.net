import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import paths from './lib/workspace-paths.js'
import { fileURLToPath } from 'node:url'

const project = fileURLToPath(new URL('..', import.meta.url))
const rejectCode = fs.readFileSync(paths.findSyncedXjyEngine(project, 'DingdanApproveReject'), 'utf8')

// 执行真实驳回脚本，验证意见写入目标订单及共享事务；不操作真实订单状态。
test('驳回意见直接保存到当前订单，保留原日志和待审批状态', () => {
  const transaction = {FromSql() {return {AddInParameter(){return this},First(){return {Id:'order',DingdanZTZ:1}}}}}
  const updates = [], logs = []
  const V8 = {CurrentUser:{Id:'reviewer',Name:'审批人'},Param:{rejectData:{Id:'order'},formData:{ShenpiYJ:'  请补合同  '}},DbTrans:transaction,
    FormEngine:{GetFormData(){return {Code:1,Data:{Id:'order'}}},
      AddFormData(table,row,trans){assert.equal(trans,transaction);logs.push({table,row});return {Code:1}},
      UptFormData(table,row,trans){assert.equal(trans,transaction);updates.push({table,row});return {Code:1}}}}
  const result = vm.runInNewContext(`(function(){${rejectCode}\n})()`,{V8})
  assert.equal(result.Code,1)
  assert.equal(updates[0].table,'Diy_Dingdan')
  assert.equal(updates[0].row.Id,'order')
  assert.equal(updates[0].row.ApprovalInformation,'请补合同')
  assert.equal(updates[0].row.DingdanZTZ,1)
  assert.match(logs[0].row.Title,/请补合同/)
})

test('详情直接读订单字段，不再查询日志或生成时间线覆盖字段值', () => {
  const form = fs.readFileSync(new URL('../src/tenants/xjy/form.js',import.meta.url),'utf8')
  const detail = fs.readFileSync(new URL('../src/pages/business/detail.vue',import.meta.url),'utf8')
  assert.doesNotMatch(form,/refreshOrderApprovalInformation|order-approval-information\.mjs/)
  assert.match(detail,/formatFieldValue\(this\.detail\[field\.name\]/)
})
