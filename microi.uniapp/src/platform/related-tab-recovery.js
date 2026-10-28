// 页签配置存在不代表列表已挂载。兜底放在父页面，子组件加载/渲染失败时仍能显示并重建。
const fieldId = (field) => String(field?.Id || field?.id || field?.Name || '')

export default {
  data() {
    return {
      relatedTabFailure: { key: '', message: '' },
      relatedTabRenderKey: 0,
      relatedMountTimer: null,
      relatedRecoveryEpoch: 0,
      relatedRecoveryActive: true
    }
  },
  watch: {
    activeFormTabKey() {
      this.clearRelatedMountCheck()
      this.relatedTabFailure = { key: '', message: '' }
      this.$nextTick(() => this.scheduleRelatedMountCheck())
    },
    loading(value) {
      if (!value) this.$nextTick(() => this.scheduleRelatedMountCheck())
    }
  },
  onShow() {
    this.relatedRecoveryActive = true
    this.$nextTick(() => this.scheduleRelatedMountCheck())
  },
  onHide() {
    this.relatedRecoveryActive = false
    this.clearRelatedMountCheck()
  },
  onUnload() {
    this.relatedRecoveryActive = false
    this.clearRelatedMountCheck()
  },
  errorCaptured(error, instance) {
    const tab = this.standaloneChildTab
    if (!this.relatedRecoveryActive || !tab) return
    // 只接管当前关联列表及其卡片后代，保留其它组件的正常错误传播。
    for (let current = instance; current && current !== this; current = current.$parent) {
      if (current.$options?.name !== 'MciBusinessRelatedList') continue
      if (current.componentDisposed || fieldId(current.field) !== fieldId(tab.field)) return
      console.error('[related-tab] render failed:', error)
      this.failRelatedTab(tab.key, '关联内容显示失败，请重新加载')
      return false
    }
  },
  methods: {
    clearRelatedMountCheck() {
      this.relatedRecoveryEpoch += 1
      clearTimeout(this.relatedMountTimer)
      this.relatedMountTimer = null
    },
    scheduleRelatedMountCheck() {
      this.clearRelatedMountCheck()
      const tab = this.standaloneChildTab
      if (!this.relatedRecoveryActive || this.loading || !tab || this.relatedTabFailure.key) return
      const epoch = this.relatedRecoveryEpoch
      const tabKey = this.activeFormTabKey
      this.relatedMountTimer = setTimeout(() => {
        if (!this.relatedRecoveryActive || epoch !== this.relatedRecoveryEpoch || tabKey !== this.activeFormTabKey || tab.key !== this.standaloneChildTab?.key) return
        this.relatedMountTimer = null
        const refs = this.$refs.standaloneRelatedList
        const lists = Array.isArray(refs) ? refs : [refs]
        const mounted = lists.some(list => list && !list.componentDisposed && fieldId(list.field) === fieldId(tab.field))
        if (!mounted) this.failRelatedTab(tab.key, '关联内容未能加载，请重试；若仍失败，请刷新小程序')
      }, 4000)
    },
    failRelatedTab(key, message) {
      this.clearRelatedMountCheck()
      this.relatedTabFailure = { key, message }
      this.standaloneRelatedAddAvailable = false
      this.standaloneRelatedFilterOpen = false
    },
    retryRelatedTab() {
      this.clearRelatedMountCheck()
      this.relatedTabRenderKey += 1
      this.relatedTabFailure = { key: '', message: '' }
      // 改变 key 销毁异常实例，不要求用户退出客户详情或清除登录状态。
      this.$nextTick(() => {
        if (!this.relatedRecoveryActive) return
        this.scheduleRelatedViewportMeasure()
        this.scheduleRelatedMountCheck()
      })
    }
  }
}
