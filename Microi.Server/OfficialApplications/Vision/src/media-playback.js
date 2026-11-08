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

/** 换源会淘汰整个解码器；旧元素排队中的事件不能暂停或改写新录像。 */
export function isCurrentMediaEvent(event, video) {
  return event == null || event.currentTarget === video
}

/**
 * 只观察解码进度，不根据画面明暗判断黑屏。seek 后若真实解码仍停滞，最多通知一次恢复；
 * 用户暂停、换源、隐藏和下一次拖动都会撤销旧定时器，恢复不得越过这些播放意图。
 * @param {any} options
 */
export function createMediaProgressGuard({getVideo, onStall, delayMs = 8000,
  setTimer = setTimeout, clearTimer = clearTimeout} = {}) {
  let generation = 0, timer = null
  const frames = video => {
    try { const value = video.getVideoPlaybackQuality?.().totalVideoFrames; return Number.isFinite(value) ? value : null }
    catch { return null }
  }
  function cancel() { generation++; if (timer !== null) clearTimer(timer); timer = null }
  return {
    cancel,
    /** @param {any} options */
    watch(options = {}) {
      const {wanted, isCurrent = () => true} = options
      cancel()
      const video = getVideo(), own = generation
      if (!video || !Number.isFinite(video.currentTime) || !isCurrent()) return
      const first = {time:video.currentTime, frames:frames(video), source:video.currentSrc || video.src || ''}
      timer = setTimer(() => {
        timer = null
        if (own !== generation || getVideo() !== video || !isCurrent() ||
          (video.currentSrc || video.src || '') !== first.source) return
        const lastFrames = frames(video), decoded = first.frames !== null && lastFrames !== null ? lastFrames > first.frames : video.readyState >= 2
        const advanced = !wanted || video.currentTime > first.time + .1
        if (!video.error && !video.seeking && video.readyState >= 2 && decoded && advanced) return
        // 原生播放在 seek 后可能自行停住。保留提交 seek 时的用户意图，由调用方再核对来源和代次。
        onStall({video, source:first.source, time:video.currentTime, wanted:!!wanted})
      }, delayMs)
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
