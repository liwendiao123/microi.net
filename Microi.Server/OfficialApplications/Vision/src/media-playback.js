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
          ? '当前视频格式无法播放，请重新选择视频或检查转码结果。'
          : '视频未能开始播放，请重试或重新连接视频源。')
        return false
      }
    }
  }
}
