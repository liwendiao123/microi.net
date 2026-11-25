import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import test from 'node:test'
import ts from 'typescript'
import { parse, compileScript } from 'vue/compiler-sfc'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { businessBlueprint, ontologyOriginals, translationProduction, visionInspection } from '../docs/.vitepress/theme/training-engine-originals.js'

const componentPath = fileURLToPath(new URL('../docs/.vitepress/theme/components/TrainingSyllabusDeck.vue', import.meta.url))
const modules = new Map()
function componentModule(filename) {
  if (modules.has(filename)) return modules.get(filename)
  const { descriptor, errors } = parse(readFileSync(filename, 'utf8'), { filename })
  assert.deepEqual(errors, [])
  let compiled = compileScript(descriptor, { id: filename, inlineTemplate: true, templateOptions: { ssr: true } }).content
  compiled = compiled.replace(/^import\s+['"][^'"]+\.scss['"];?\s*$/gm, '')
    .replace(/from\s+['"]([^'"]+)['"]/g, (_, name) => {
      let url
      if (name === 'vitepress') {
        const source = `import {ref} from ${JSON.stringify(import.meta.resolve('vue'))}; export const useData=()=>({isDark:ref(false)});`
        url = `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`
      } else if (name.endsWith('.vue')) url = componentModule(resolve(dirname(filename), name))
      else url = name.startsWith('.') ? pathToFileURL(resolve(dirname(filename), name)).href : import.meta.resolve(name)
      return `from ${JSON.stringify(url)}`
    })
  const javascript = ts.transpileModule(compiled, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
  const url = `data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`
  modules.set(filename, url)
  return url
}

const attribute = (node, name) => node.props?.find(prop => prop.type === 6 && prop.name === name)?.value?.content
function elements(node, predicate) {
  return [...(node?.type === 1 && predicate(node) ? [node] : []), ...(node?.children || []).flatMap(child => elements(child, predicate))]
}
let rendered
async function renderDeck() {
  rendered ??= import(componentModule(componentPath)).then(({ default: component }) => renderToString(createSSRApp(component)))
  return rendered
}

test('真实培训 SSR 渲染完整技术演示及专题原图，移除重复文字讲义', async () => {
  const html = await renderDeck()
  const { descriptor, errors } = parse(`<template>${html}</template>`)
  assert.deepEqual(errors, [])
  const root = descriptor.template.ast
  assert.doesNotMatch(html, /mci-training-transcript|文字讲义/u)
  const slides = elements(root, node => (attribute(node, 'class') || '').split(' ').includes('mci-training-slide'))
  assert.equal(slides.length, 49)
  assert.equal(new Set(slides.map(slide => attribute(slide, 'id'))).size, 49)
  assert.ok(elements(slides[0], node => node.tag === 'a' && attribute(node, 'href') === '#slide-49').length)
  const gallery = index => elements(slides[index], node => node.tag === 'img').map(image => attribute(image, 'src'))
  assert.equal(gallery(33).length, 2)
  assert.ok(gallery(33).includes(visionInspection.url))
  assert.deepEqual(gallery(37), [translationProduction.url])
  assert.deepEqual(gallery(45), ontologyOriginals.map(image => image.url))
  assert.ok(gallery(45).includes(businessBlueprint.url))
  for (const slide of slides.filter(node => (attribute(node, 'class') || '').includes('is-kind-engine'))) {
    assert.ok(elements(slide, node => node.tag === 'a' && attribute(node, 'href')?.startsWith('/doc/')).length)
  }
})
