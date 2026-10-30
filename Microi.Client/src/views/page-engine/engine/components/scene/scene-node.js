import { defineComponent, h, defineAsyncComponent } from 'vue'
import * as Icons from '@element-plus/icons-vue'
import { sceneInstances, sceneStyle, sceneValue, sceneResolve, sceneLink, sceneProgress, sceneNodeTypes } from '../../utils/scene-runtime.js'

// 图表独立懒加载；基础场景及服务端静态渲染不依赖 Canvas 或浏览器全局对象。
const SceneChart = defineAsyncComponent(() => import('./scene-chart.vue'))
const SceneVectorChart = defineAsyncComponent(() => import('./scene-vector-chart.vue'))
const textTags = new Set(['h1', 'h2', 'h3', 'h4', 'p', 'span', 'small', 'strong', 'em', 'div'])

export const SceneNode = defineComponent({
  name: 'PageEngineSceneNode',
  props: { node: Object, scope: { type: Object, default: () => ({}) }, width: { type: Number, default: 1440 }, dark: Boolean, depth: { type: Number, default: 0 }, design: Boolean, actionHandler: Function },
  setup(props) {
    return () => {
      const node = props.node || {}
      if (props.depth > 24 || !sceneNodeTypes.includes(node.type)) return null
      const instances = sceneInstances(node, props.scope)
      return instances.map(({ node: item, scope, key }, index) => {
        if (item.visible !== undefined && !sceneValue(item.visible, scope)) return null
        const value = key => sceneValue(item[key], scope)
        const style = sceneStyle(item, scope, props.width, props.dark)
        const classes = ['pe-scene-node', `pe-scene-${item.type}`, item.surface && `pe-scene-surface-${['card', 'glass', 'soft', 'transparent'].includes(item.surface) ? item.surface : 'card'}`, !props.design && item.hover === 'lift' && 'pe-scene-hover-lift', !props.design && item.pointer === 'glow' && 'pe-scene-pointer-glow', !props.design && item.enter === 'rise' && 'pe-scene-enter', !props.design && ['scan', 'drift', 'marquee', 'pulse'].includes(item.motion) && `pe-scene-motion-${item.motion}`]
        const base = { key: key ?? item.id ?? index, class: classes, style, 'data-scene-node': item.id || undefined, 'data-scene-pointer': item.pointer === 'glow' ? '' : undefined, 'data-scene-dock': !props.design && item.dock === 'content-bottom' ? 'bottom' : undefined }
        const children = () => (Array.isArray(item.children) ? item.children.slice(0, 1000) : []).map((child, i) => h(SceneNode, { key: child.id || i, node: child, scope, width: props.width, dark: props.dark, design: props.design, actionHandler: props.actionHandler, depth: props.depth + 1 }))
        if (item.type === 'text' || item.type === 'badge') return h(item.type === 'badge' ? 'span' : textTags.has(item.tag) ? item.tag : 'p', base, String(value('text') ?? ''))
        if (item.type === 'icon') {
          const shapes = sceneResolve(item.shapes, scope)
          if (Array.isArray(shapes)) {
            const tags = new Set(['path', 'line', 'polyline', 'polygon', 'circle', 'rect', 'ellipse'])
            const attrs = new Set(['d', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'width', 'height', 'cx', 'cy', 'r', 'rx', 'ry', 'points', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin'])
            // 图标几何只能由白名单 SVG 原语表达，不能传入 SVG/HTML 正文或事件属性。
            const nodes = shapes.slice(0, 40).filter(shape => tags.has(shape?.type)).map(shape => h(shape.type, Object.fromEntries(Object.entries(shape.attrs || {}).filter(([key, value]) => attrs.has(key) && ['number', 'string'].includes(typeof value) && !/url\s*\(|[<>]/i.test(String(value))))))
            return h('span', { ...base, 'aria-hidden': 'true' }, [h('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8 }, nodes)])
          }
          const Icon = Icons[value('icon')]
          return h('span', { ...base, 'aria-hidden': 'true' }, Icon ? [h(Icon)] : String(value('text') || ''))
        }
        if (item.type === 'image') {
          const src = sceneLink(value('src'))
          return src ? h('img', { ...base, src, alt: value('alt') || '', loading: 'lazy' }) : null
        }
        if (item.type === 'link' || item.type === 'button') {
          const href = sceneLink(value('href'))
          const content = [...(item.text ? [String(value('text') ?? '')] : []), ...children()]
          if (item.type === 'button' && ['refresh', 'fullscreen'].includes(item.action)) return h('button', { ...base, type: 'button', 'aria-label': value('label') || value('text') || item.action, onClick: () => { if (!props.design) props.actionHandler?.(item.action) } }, content)
          // 只有声明的安全导航会产生交互；未绑定动作不可伪装成可点击按钮。
          return href ? h('a', { ...base, href, target: item.target === '_blank' ? '_blank' : undefined, rel: item.target === '_blank' ? 'noopener noreferrer' : undefined, onClick: props.design ? event => event.preventDefault() : undefined }, content) : h('span', { ...base, 'aria-disabled': item.type === 'button' ? 'true' : undefined }, content)
        }
        if (item.type === 'metric') return h('div', base, [
          h('span', { class: 'pe-scene-metric-label' }, String(value('label') ?? '')),
          h('div', { class: 'pe-scene-metric-value' }, [String(value('value') ?? '—'), item.unit ? h('small', String(value('unit'))) : null]),
          item.caption ? h('span', { class: 'pe-scene-metric-caption' }, String(value('caption'))) : null,
          ...children(),
        ])
        if (item.type === 'progress') {
          const progress = sceneProgress(value('value'))
          return h('div', { ...base, role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': progress, 'aria-label': value('label') || undefined }, [h('span', { class: 'pe-scene-progress-fill', style: { width: `${progress}%`, background: style.color || 'var(--el-color-primary)' } })])
        }
        if (item.type === 'chart') return h(item.renderer === 'vector' ? SceneVectorChart : SceneChart, { ...base, option: sceneResolve(item.option || {}, scope), dark: props.dark, design: props.design, height: style.height || '260px' })
        if (item.type === 'sparkline') {
          const values = sceneResolve(item.values, scope)
          const list = Array.isArray(values) ? values.slice(0, 300).map(Number).filter(Number.isFinite) : []
          const min = Math.min(...list), range = Math.max(...list) - min || 1
          if (item.variant === 'bars') {
            const max = Math.max(1, ...list)
            return h('div', { ...base, style: { ...style, display: 'flex', alignItems: 'flex-end', gap: '2px' }, 'aria-hidden': 'true' }, list.map(number => h('span', { style: { flex: 1, minHeight: '2px', height: `${Math.max(2, Math.round(number / max * 20))}px`, borderRadius: '2px 2px 0 0', background: 'linear-gradient(180deg,rgba(34,211,238,.95),rgba(59,130,246,.14))' } })))
          }
          const points = list.map((y, x) => `${list.length > 1 ? x * 100 / (list.length - 1) : 0},${30 - (y - min) * 28 / range}`).join(' ')
          return h('svg', { ...base, viewBox: '0 0 100 32', preserveAspectRatio: 'none', 'aria-hidden': 'true' }, [h('polyline', { points, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'vector-effect': 'non-scaling-stroke' })])
        }
        if (item.type === 'table') {
          const rows = sceneResolve(item.rows, scope), columns = Array.isArray(item.columns) ? item.columns : []
          const cell = (row, col) => {
            let value = sceneValue(`{{${col.field}}}`, row)
            if (col.format === 'number' && value !== '') value = Number(value).toLocaleString('zh-CN')
            return h('td', { style: sceneStyle({ style: { ...item.cellStyle, ...col.cellStyle } }, row, props.width, props.dark) }, [h(col.kind === 'badge' || col.kind === 'code' ? 'span' : 'span', { class: col.kind === 'badge' ? 'pe-scene-table-badge' : col.kind === 'code' ? 'pe-scene-table-code' : undefined }, String(value ?? ''))])
          }
          return h('div', base, [h('table', { class: 'pe-scene-native-table', style: sceneStyle({ style: item.tableStyle }, scope, props.width, props.dark) }, [
            h('thead', [h('tr', columns.map(col => h('th', { style: sceneStyle({ style: { ...item.headerStyle, minWidth: col.minWidth } }, scope, props.width, props.dark) }, String(col.label || ''))))]),
            h('tbody', Array.isArray(rows) && rows.length ? rows.slice(0, 500).map(row => h('tr', columns.map(col => cell(row, col)))) : [h('tr', [h('td', { colspan: columns.length, style: { textAlign: 'center', padding: '26px' } }, item.emptyText || '暂无数据')])]),
          ])])
        }
        if (item.type === 'divider') return h('hr', base)
        return h('div', base, children())
      })
    }
  },
})
