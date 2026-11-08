import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { parse } from '@vue/compiler-sfc'
import { baseParse, ElementTypes, NodeTypes } from '@vue/compiler-dom'

const projectRoot = fileURLToPath(new URL('../', import.meta.url))

// 迁移自 jimaapp 的已验证修复：Vue 3 只展开带结构指令或插槽的 template，
// 普通 template 会成为 WebView 中隐藏内容的 HTML 元素，语法正确也会使字段不可见。
function findInertTemplates(template) {
  const result = []
  function visit(node) {
    if (node.type === NodeTypes.ELEMENT && node.tag === 'template' && node.tagType === ElementTypes.ELEMENT) {
      result.push(node.loc.start.line)
    }
    for (const child of node.children || []) visit(child)
  }
  visit(baseParse(template))
  return result
}

function vueFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name)
    if (entry.isDirectory()) return vueFiles(file)
    return entry.isFile() && entry.name.endsWith('.vue') ? [file] : []
  })
}

function inspectTemplate(file) {
  const { descriptor, errors } = parse(readFileSync(file, 'utf8'))
  assert.deepEqual(errors, [], `${path.relative(projectRoot, file)} 必须可解析`)
  return descriptor.template ? findInertTemplates(descriptor.template.content) : []
}

test('识别会隐藏字段标签和输入控件的普通 template', () => {
  assert.deepEqual(findInertTemplates('<view><template><text>标题</text><input /></template></view>'), [1])
})

for (const wrapper of ['v-if="visible"', 'v-for="field in fields"', '#fixed']) {
  test(`保留正常展开的 template ${wrapper}`, () => {
    assert.deepEqual(findInertTemplates(`<view><template ${wrapper}><text>标题</text></template></view>`), [])
  })
}

for (const relative of [
  'src/pages/native-form/index.vue',
  'profiles/microi/overrides/src/pages/native-form/index.vue'
]) {
  test(`${relative} 的新增、编辑和查看字段不能落入隐藏的原生 template`, () => {
    assert.deepEqual(inspectTemplate(path.join(projectRoot, relative)), [],
      '字段应直接渲染到行容器，避免普通 template 隐藏内部所有标签和控件')
  })
}

test('共享页面、组件及所有 Profile 不再包含同类隐藏模板', () => {
  const findings = []
  for (const file of [...vueFiles(path.join(projectRoot, 'src')), ...vueFiles(path.join(projectRoot, 'profiles'))]) {
    for (const line of inspectTemplate(file)) findings.push(`${path.relative(projectRoot, file)}:${line}`)
  }
  assert.deepEqual(findings, [], '其他业务页面也必须避免同类模板内容隐藏问题')
})
