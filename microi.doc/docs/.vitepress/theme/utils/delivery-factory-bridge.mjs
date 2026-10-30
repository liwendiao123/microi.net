export const DELIVERY_FACTORY_CHANNEL = 'microi-delivery-factory'

/** 只接受当前 CDN iframe 的消息，避免同源的其它应用修改官网主题。 */
export function createDeliveryFactoryBridge({ origin, getTarget, readTheme, writeTheme, onReady, onError }) {
  let visible = false
  function send(type, values = {}) {
    getTarget()?.postMessage({ type: `${DELIVERY_FACTORY_CHANNEL}:${type}`, ...values }, origin)
  }
  function sendTheme() { send('theme', { theme: readTheme() }) }
  function setVisible(value) {
    visible = Boolean(value)
    send('visibility', { visible })
  }
  function synchronize() {
    sendTheme()
    send('visibility', { visible })
  }
  function receive(event) {
    const target = getTarget()
    if (!target || event.origin !== origin || event.source !== target || !event.data || typeof event.data !== 'object') return
    const { type, theme } = event.data
    if (type === `${DELIVERY_FACTORY_CHANNEL}:theme-ready`) { synchronize(); return }
    if (type === `${DELIVERY_FACTORY_CHANNEL}:ready`) { onReady(); synchronize(); return }
    if (type === `${DELIVERY_FACTORY_CHANNEL}:error`) { onError(); return }
    if (type !== `${DELIVERY_FACTORY_CHANNEL}:theme-change` || !['light', 'dark'].includes(theme)) return
    // 官网主题仍由 VitePress 管理，相同值不重复写入，以免双方消息形成循环。
    if (theme !== readTheme()) writeTheme(theme)
  }
  return { receive, sendTheme, setVisible, synchronize }
}
