/** 播放 Promise 可被暂停、换源或卸载取消；旧请求不得反写新媒体的状态。 */
export function createMediaPlayback(getVideo, onBlocked, onError) {
  let generation = 0
  return {
    invalidate() { generation++ },
    pause() { generation++; getVideo()?.pause() },
    async play(isCurrent = () => true) {
      const video = getVideo(), attempt = ++generation
      if (!video || !isCurrent()) return false
      const current = () => attempt === generation && video === getVideo() && isCurrent()
      try {
        await video.play()
        return current() && !video.paused
      } catch (error) {
        if (!current() || error?.name === 'AbortError') return false
        if (error?.name === 'NotAllowedError') onBlocked()
        else onError(error?.name === 'NotSupportedError'
          ? '播放器未能解码当前画面，请重新连接录像。'
          : '视频未能开始播放，请重试或重新连接视频源。')
        return false
      }
    }
  }
}

/** 录像分析锁住采样帧；暂停、切源、拖动后，迟到结果不得恢复播放。 */
export function isPlaybackFrameCurrent(resultTime, mediaTime) {
  return Number.isFinite(resultTime) && Number.isFinite(mediaTime) && Math.abs(resultTime - mediaTime) <= .12
}

export function createAnalysisHold(getVideo, onChange = (held = false) => {}) {
  let active = null
  function cancel() { active = null; onChange(false) }
  return {
    get held() { return active !== null },
    begin({enabled = true} = {}) {
      // 默认连续观看不锁帧；只有用户明确选择跟随分析时才暂停媒体。
      if (!enabled) return null
      const video = getVideo()
      if (active || !video || video.paused || video.seeking) return null
      const lease = {video, time: video.currentTime}
      active = lease; onChange(true); video.pause()
      return lease
    },
    cancel,
    async release(lease, resume, isCurrent = () => true) {
      if (!lease || active !== lease) return false
      const valid = lease.video === getVideo() && !lease.video.seeking &&
        Math.abs(lease.video.currentTime - lease.time) < .1 && isCurrent()
      cancel()
      return valid ? await resume() : false
    }
  }
}
