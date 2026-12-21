import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const workspace = fileURLToPath(new URL('../../', import.meta.url))
const temporary = path.join(workspace, '.tmp')

function checkDirectory(directory) {
  const stat = fs.lstatSync(directory, { bigint: true })
  assert.ok(stat.isDirectory() && !stat.isSymbolicLink(), `临时目录被替换或指向链接：${directory}`)
  return stat
}

export function createDocTestDirectory(context, group) {
  assert.ok(['microi-doc-image-tests', 'microi-docs-training-download-tests'].includes(group))
  const parent = path.join(temporary, group)
  for (const directory of [temporary, parent]) {
    fs.mkdirSync(directory, { recursive: true })
    checkDirectory(directory)
  }
  const root = fs.mkdtempSync(path.join(parent, 'case-'))
  const owner = checkDirectory(root)
  context.after(() => {
    checkDirectory(temporary)
    checkDirectory(parent)
    const current = checkDirectory(root)
    assert.ok(owner.dev === current.dev && owner.ino === current.ino, `临时目录归属已变更：${root}`)
    fs.rmSync(root, { recursive: true })
    assert.equal(fs.lstatSync(root, { throwIfNoEntry: false }), undefined)
  })
  return root
}
