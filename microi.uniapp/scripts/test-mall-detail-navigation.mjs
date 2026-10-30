import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'

const source = fs.readFileSync(new URL('../src/pages/mall/detail.vue', import.meta.url), 'utf8')
const method = source.match(/    goBack\(\) \{[\s\S]*?\n    \}/)?.[0]
assert.ok(method, '商品详情页必须提供返回动作')
assert.match(source, /class="nav-back" @tap="goBack"/)

function runBack(initialStack) {
  const stack = [...initialStack]
  const switches = []
  const { goBack } = vm.runInNewContext(`({ ${method} })`, {
    uni: {
      navigateBack(options) {
        assert.equal(options.delta, 1)
        if (stack.length > 1) stack.pop()
        else options.fail?.({ errMsg: 'navigateBack:fail cannot navigate back at first page' })
      },
      switchTab({ url }) {
        switches.push(url)
        stack.splice(0, stack.length, url)
      }
    }
  })
  goBack()
  return { stack, switches }
}

for (const previous of ['/pages/mall/index', '/pages/business/detail?id=order-1']) {
  test(`商品详情正常进入后返回原页面：${previous}`, () => {
    assert.deepEqual(runBack([previous, '/pages/mall/detail?id=product-1']), {
      stack: [previous], switches: []
    })
  })
}

test('分享卡片直接打开商品详情，没有上一页时返回商城 Tab', () => {
  const result = runBack(['/pages/mall/detail?id=product-1'])
  assert.deepEqual(result, { stack: ['/pages/mall/index'], switches: ['/pages/mall/index'] })
  const pages = JSON.parse(fs.readFileSync(new URL('../profiles/xjy/pages.json', import.meta.url), 'utf8'))
  assert.ok(pages.tabBar.list.some(item => `/${item.pagePath}` === result.stack[0]),
    'switchTab 的目标必须是当前交付 Profile 中的真实 Tab')
})

test('返回 API 在无可用历史时失败，仍可离开商品详情', () => {
  assert.deepEqual(runBack([]), { stack: ['/pages/mall/index'], switches: ['/pages/mall/index'] })
})
