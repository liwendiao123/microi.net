import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const eventPath = new URL('../../Microi-V8-Engine/集福鲤平台 (api.jifulii.com)/xjy.Product.Internal/表单引擎/售后订单（Diy_ShouhouDD）/表单V8事件/后端表单提交前V8事件（SubmitBeforeServerV8）.js', import.meta.url)
const runEvent = new vm.Script(`(function () { ${fs.readFileSync(eventPath, 'utf8')}\n })()`)
const oldForm = { TenantId: 'merchant', ShouhouRYID: 'old', ShouhouRY: '原负责人', ShouhouRYDH: '100' }
const employee = { Id: 'new', Name: '新负责人', Phone: '200', TenantId: 'merchant', State: 1, IsDeleted: 0 }

function edit(form, { action = 'Update', target = employee } = {}) {
  let reads = 0
  const transaction = {}
  const V8 = {
    Form: { ...form },
    OldForm: oldForm,
    FormSubmitAction: action,
    DbTrans: transaction,
    FormEngine: {
      GetFormData(table, query, passed) {
        reads++
        assert.equal(table, 'Sys_User')
        assert.ok(['old', 'new'].includes(query.Id))
        assert.equal(passed, transaction)
        return target ? { Code: 1, Data: target } : { Code: 2 }
      }
    }
  }
  const result = runEvent.runInNewContext({ V8 })
  return { result, form: V8.Form, reads }
}

for (const action of ['Update', 'Upt']) {
  test(`${action} 改派只接受同商家有效账号并使用权威姓名和电话`, () => {
    const allowed = edit({ ShouhouRYID: 'new', ShouhouRY: '伪造姓名', ShouhouRYDH: '伪造电话' }, { action })
    assert.equal(allowed.result, undefined)
    assert.equal(allowed.form.ShouhouRY, employee.Name)
    assert.equal(allowed.form.ShouhouRYDH, employee.Phone)
    assert.equal(allowed.reads, 1)

    for (const target of [{ ...employee, TenantId: 'other' }, { ...employee, State: 0 }, { ...employee, IsDeleted: 1 }, null]) {
      assert.equal(edit({ ShouhouRYID: 'new' }, { action, target }).result.Code, 0)
    }
  })
}

test('历史异常任务只修改其他字段不被阻止，伪造姓名和跨商家转移均被拒绝', () => {
  assert.equal(edit({ ChuliJG: '原有编辑' }).reads, 0)
  assert.equal(edit({ ShouhouRY: '伪造姓名' }, { target: null }).result.Code, 0)
  assert.equal(edit({ ShouhouRYID: 'new', TenantId: 'other' }).result.Code, 0)
  assert.equal(edit({ ShouhouRYID: 'new', TenantId: 'other' }, { target: { ...employee, TenantId: 'other' } }).result.Code, 0)
  const cleared = edit({ ShouhouRYID: '' })
  assert.equal(cleared.form.ShouhouRY, '')
  assert.equal(cleared.form.ShouhouRYDH, '')
})
