const path = require('node:path')

const subpackageModules = {
  'pages/business': [
    'platform/related-tab-recovery',
    'tenants/xjy/customer-detail-permissions',
    'tenants/xjy/customer-list-summary',
    'tenants/xjy/customer-relation-query',
    'tenants/xjy/device-iot-control',
    'tenants/xjy/device-iot-schedule',
    'tenants/xjy/list-status-counts',
    'tenants/xjy/order-list-summary',
    'tenants/xjy/performance-stats'
  ],
  'pages/native-form': [
    'platform/current-user-profile',
    'platform/form-record-adapter',
    'platform/form-subsections',
    'platform/native-form-actions'
  ],
  'pages/task': [
    'tenants/xjy/map-scope',
    'tenants/xjy/task-scan-permission'
  ],
  'pages/complaint': ['tenants/xjy/complaint'],
  'pages/native': [
    'platform/checkin-photo-upload',
    'platform/checkin-statistics',
    'platform/reminders',
    'platform/service-notifications',
    'tenants/xjy/service-record-view',
    'tenants/xjy/task-draft-media'
  ]
}

const destinations = new Map(Object.entries(subpackageModules).flatMap(([subpackage, modules]) =>
  modules.map(module => [module, `${subpackage}/${module}`])))

function wechatSubpackageChunks(env = process.env) {
  return {
    name: 'microi-wechat-subpackage-chunks',
    apply: (_, { command }) => command === 'build' && env.UNI_PLATFORM === 'mp-weixin' && env.MICROI_PROFILE === 'xjy',
    outputOptions: {
      order: 'post',
      handler(output) {
        const defaultChunk = output.manualChunks
        if (typeof defaultChunk !== 'function') return
        return {
          ...output,
          manualChunks(id, graph) {
            const original = defaultChunk(id, graph)
            const source = path.relative(env.UNI_INPUT_DIR, id).replace(/\\/g, '/').replace(/\.(?:mjs|js)$/, '')
            return original === source ? destinations.get(source) || original : original
          }
        }
      }
    }
  }
}

module.exports = { wechatSubpackageChunks }
