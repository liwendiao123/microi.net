import { readFileSync } from 'node:fs'
import { parse as parseJavaScript } from 'acorn'
import { parse as parseComponent } from '@vue/compiler-sfc'

const file = new URL('../../src/components/mci-business-related-list/mci-business-related-list.vue', import.meta.url)
const source = parseComponent(readFileSync(file, 'utf8')).descriptor.script.content
const names = new Set([
  'RELATED_ORDER_FIELD', 'orderDirection', 'resolveStatusOptions', 'reconcileStatusSelection',
  'relatedListOrder', 'formatRelatedSummaryMoney',
  'loadRelatedListSummary', 'parseArrayConfig', 'normalizedId', 'tableChildRequiresModuleQuery'
])
const { body } = parseJavaScript(source, { sourceType: 'module', ecmaVersion: 'latest' })
const declarations = body.filter(node =>
  node.type === 'FunctionDeclaration' && names.has(node.id.name) ||
  node.type === 'VariableDeclaration' && node.declarations.some(declaration => names.has(declaration.id.name))
).map(node => source.slice(node.start, node.end)).join('\n')
const exports = `export { resolveStatusOptions, reconcileStatusSelection, relatedListOrder,
  loadRelatedListSummary, tableChildRequiresModuleQuery }`
const helpers = await import(`data:text/javascript,${encodeURIComponent(`${declarations}\n${exports}`)}`)

export const { resolveStatusOptions, reconcileStatusSelection, relatedListOrder,
  loadRelatedListSummary, tableChildRequiresModuleQuery } = helpers
