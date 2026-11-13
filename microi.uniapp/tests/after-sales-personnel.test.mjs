import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'

// 执行真实租户表单钩子，验证选项原始行到提交值的完整链路，不请求或写入业务数据。
const source = fs.readFileSync(new URL('../src/tenants/xjy/form.js', import.meta.url), 'utf8')
  .replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"]\s*/g, '')
  .replace(/export default/g, 'const exported =')
  .replace(/export (?=(?:async )?function|const)/g, '')
const hooks = vm.runInNewContext(`${source}; exported`, { console, setTimeout, clearTimeout })

function context(mode = 'Add', form = {}) {
  const ctx = { tableName: 'Diy_ShouhouDD', mode, form: { ...form }, state: {}, definition: { fields: [] } }
  ctx.patchForm = patch => Object.assign(ctx.form, patch)
  return ctx
}

test('售后原生表单仅收款展示独立日期，类型切换不再复用流程时间', () => {
  for (const mode of ['Add', 'Edit', 'View']) {
    const ctx = context(mode, { Leixing: '收款', LeixingZ: 10 })
    for (const name of ['YujiSKSJ', 'KaipiaoSJ', 'ShoukuanDZSJ']) {
      assert.equal(hooks.getFieldPresentation(ctx, { Name: name }).visible, true)
      ctx.form.Leixing = '维修'
      assert.equal(hooks.getFieldPresentation(ctx, { Name: name }).visible, false)
      ctx.form.Leixing = '收款'
    }
    for (const name of ['ShangmenSJ', 'FinishTime']) assert.equal(hooks.getFieldPresentation(ctx, { Name: name }).visible, false)
  }
})

for (const mode of ['Add', 'Edit']) {
  for (const shape of ['raw', 'option']) {
    test(`${mode}/${shape}: 售后任务选择、切换、清空人员时同步电话与隐藏 ID`, async () => {
      const ctx = context(mode, { ShouhouRYDH: '133', ShouhouRYID: 'old' })
      for (const person of [
        { Id: 'first', Name: '人员甲', Phone: 'phone-a' },
        { Id: 'second', Name: '人员乙', Phone: 'phone-b' },
        { Id: 'no-phone', Name: '无电话人员', Phone: null }
      ]) {
        const result = await hooks.handleFieldSelect(ctx, {
          field: { Name: 'ShouhouRY', Label: '服务人员' }, value: person.Name,
          ...(shape === 'raw' ? { raw: person } : { option: { raw: person } })
        })
        assert.equal(result.handled, true)
        assert.equal(ctx.form.ShouhouRYID, person.Id)
        assert.equal(ctx.form.ShouhouRYDH, person.Phone || '')
        const submit = await hooks.beforeSubmit(ctx)
        assert.equal(submit.ShouhouRYID, person.Id)
        assert.equal(submit.ShouhouRYDH, person.Phone || '')
      }
      await hooks.handleFieldSelect(ctx, {
        field: { Name: 'ShouhouRY' }, cleared: true,
        raw: { Id: 'stale', Phone: 'stale-phone' }
      })
      assert.equal(ctx.form.ShouhouRYID, '')
      assert.equal(ctx.form.ShouhouRYDH, '')
      assert.equal((await hooks.beforeSubmit(ctx)).ShouhouRYID, '')
    })
  }
}

test('提交读取当前电话，保留手动修订以及原有定位联动', async () => {
  const ctx = context('Add')
  ctx.state.businessLocationValues = { Dizhi: '定位地址' }
  await hooks.handleFieldSelect(ctx, { field: { Name: 'ShouhouRY' }, raw: { Id: 'staff', Phone: 'phone' } })
  ctx.form.ShouhouRYDH = 'manual-phone'
  const submit = await hooks.beforeSubmit(ctx)
  assert.equal(submit.ShouhouRYDH, 'manual-phone')
  assert.equal(submit.ShouhouRYID, 'staff')
  assert.equal(submit.Dizhi, '定位地址')
})

test('未更换人员的编辑表单保持原快照，其他字段及多选不触发人员回填', async () => {
  const ctx = context('Edit', { ShouhouRYID: 'existing', ShouhouRYDH: 'existing-phone' })
  for (const payload of [
    { field: { Name: 'Unrelated' }, raw: { Id: 'other', Phone: 'other-phone' } },
    { field: { Name: 'ShouhouRY' }, multiple: true, raw: [] }
  ]) assert.equal((await hooks.handleFieldSelect(ctx, payload)).handled, false)
  assert.equal(ctx.form.ShouhouRYDH, 'existing-phone')
  assert.equal(Object.hasOwn(await hooks.beforeSubmit(ctx), 'ShouhouRYDH'), false)
})

for (const mode of ['Add', 'Edit']) {
  test(`${mode}: 设备故障选择、切换、缺少电话和清除人员时同步电话及提交值`, async () => {
    const ctx = context(mode, { AssignUserPhone: 'old-phone' })
    ctx.tableName = 'diy_xjy_iot_fault'
    const field = { Name: 'AssignUserId', Label: '售后人员' }
    for (const payload of [
      { raw: { Id: 'first', Phone: 'phone-a' }, value: 'first', phone: 'phone-a' },
      { option: { raw: { Id: 'second', Phone: 'phone-b' } }, value: 'second', phone: 'phone-b' },
      { raw: { Id: 'no-phone', Phone: null }, value: 'no-phone', phone: '' }
    ]) {
      ctx.form.AssignUserId = payload.value
      assert.equal((await hooks.handleFieldSelect(ctx, { field, ...payload })).handled, true)
      assert.equal(ctx.form.AssignUserPhone, payload.phone)
      assert.equal((await hooks.beforeSubmit(ctx)).AssignUserPhone, payload.phone)
      assert.equal(ctx.form.AssignUserId, payload.value)
    }
    ctx.form.AssignUserPhone = 'previous-phone'
    assert.equal((await hooks.handleFieldChange(ctx, { field, value: '' })).handled, true)
    assert.equal(ctx.form.AssignUserPhone, '')
    await hooks.handleFieldSelect(ctx, { field, cleared: true, raw: { Phone: 'stale-phone' } })
    assert.equal(ctx.form.AssignUserPhone, '')
    assert.equal((await hooks.beforeSubmit(ctx)).AssignUserPhone, '')
  })
}

test('故障编辑未更换人员时保留原电话，其他字段、表单和多选不触发联动', async () => {
  const ctx = context('Edit', { AssignUserPhone: 'existing-phone' })
  ctx.tableName = 'diy_xjy_iot_fault'
  for (const payload of [
    { field: { Name: 'RecipientName' }, raw: { Phone: 'other-phone' } },
    { field: { Name: 'AssignUserId' }, multiple: true, raw: [] }
  ]) assert.equal((await hooks.handleFieldSelect(ctx, payload)).handled, false)
  assert.equal(ctx.form.AssignUserPhone, 'existing-phone')
  assert.equal(Object.hasOwn(await hooks.beforeSubmit(ctx), 'AssignUserPhone'), false)
  ctx.tableName = 'Unrelated'
  assert.equal((await hooks.handleFieldSelect(ctx, { field: { Name: 'AssignUserId' }, raw: { Phone: 'other' } })).handled, false)
})
