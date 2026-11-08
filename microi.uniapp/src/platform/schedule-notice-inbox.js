import appConfig from '@/config.js'
import { getToken, getUser, V8 } from '@/utils/request.js'
import { connectSignalR, getSignalR } from '@/utils/signalr.js'
import { readScheduleNotices } from '@/platform/schedule-notices.mjs'

const EVENT = 'ReceivePlatformNotification'
const REQUEST_OPTIONS = { checkCode: false, silentError: true, timeout: 8000 }
const CONNECTED_REFRESH_MS = 60000
const DISCONNECTED_REFRESH_MS = 15000
const FAILED_REFRESH_MS = 30000

function currentScope() {
  const id = getUser()?.Id
  return appConfig.profileId === 'microi' && id && getToken()
    ? JSON.stringify([appConfig.apiBase, appConfig.osClient, id])
    : ''
}

export function scheduleNoticeInbox({ unreadOnly = false } = {}) {
  return {
    data() { return { scheduleNotices: [] } },
    methods: {
      startScheduleNoticeInbox() {
        this.stopScheduleNoticeInbox()
        const scope = currentScope()
        if (scope !== this._scheduleNoticeScope) this.scheduleNotices = []
        this._scheduleNoticeScope = scope
        if (!scope) return
        const client = getSignalR()
        const refresh = () => this.refreshScheduleNotices()
        this._scheduleNoticeClient = client
        this._scheduleNoticeHandler = refresh
        client.on(EVENT, refresh)
        client.on('_connected', refresh)
        // 切回页面直接回读，实时连接尚未就绪时也能刷新。
        refresh()
        if (!client.isConnected) connectSignalR().catch(() => {})
      },
      stopScheduleNoticeInbox() {
        clearTimeout(this._scheduleNoticeTimer)
        if (this._scheduleNoticeHandler) {
          this._scheduleNoticeClient?.off(EVENT, this._scheduleNoticeHandler)
          this._scheduleNoticeClient?.off('_connected', this._scheduleNoticeHandler)
        }
        this._scheduleNoticeTimer = null
        this._scheduleNoticeClient = null
        this._scheduleNoticeHandler = null
        this._scheduleNoticeRequest = null
      },
      async refreshScheduleNotices() {
        const scope = currentScope()
        if (!scope || scope !== this._scheduleNoticeScope || !this._scheduleNoticeClient) return
        clearTimeout(this._scheduleNoticeTimer)
        const request = {}
        this._scheduleNoticeRequest = request
        const isCurrent = () => this._scheduleNoticeRequest === request && scope === currentScope()
        let succeeded = false
        try {
          const response = await V8.ApiEngine.Run('msg_internal_list', {
            _PageIndex: 1, _PageSize: 100, ...(unreadOnly ? { IsRead: 0 } : {})
          }, REQUEST_OPTIONS)
          const result = typeof response === 'string' ? JSON.parse(response) : response
          if (isCurrent() && Number(result?.Code) === 1) {
            this.scheduleNotices = readScheduleNotices(result.Data)
            succeeded = true
          }
        } catch (error) {
          // 短暂断网时保留本次登录已读取的提醒，等下一次回读。
        } finally {
          if (isCurrent()) {
            const refreshDelay = succeeded
              ? (this._scheduleNoticeClient.isConnected ? CONNECTED_REFRESH_MS : DISCONNECTED_REFRESH_MS)
              : FAILED_REFRESH_MS
            this._scheduleNoticeTimer = setTimeout(() => this.refreshScheduleNotices(), refreshDelay)
          }
        }
      },
      openScheduleNotice(notice) {
        const scope = currentScope()
        if (!notice || !scope || scope !== this._scheduleNoticeScope) return
        uni.showModal({
          title: notice.title,
          content: notice.content || notice.title,
          showCancel: false,
          confirmText: '知道了',
          success: async ({ confirm }) => {
            if (!confirm || notice.read || scope !== currentScope()) return
            try {
              const result = await V8.ApiEngine.Run('msg_internal_mark_read', { Id: notice.id }, REQUEST_OPTIONS)
              if (scope !== currentScope()) return
              if (Number(result?.Code) !== 1) throw new Error('无法标为已读')
              this._scheduleNoticeRequest = null
              this.scheduleNotices = this.scheduleNotices.flatMap(item => item.id !== notice.id
                ? [item]
                : unreadOnly ? [] : [{ ...item, read: true }])
              this.refreshScheduleNotices()
            } catch (error) {
              if (scope === currentScope()) uni.showToast({ title: '未能标为已读，请重试', icon: 'none' })
            }
          }
        })
      }
    }
  }
}
