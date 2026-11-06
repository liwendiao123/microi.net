import throttle from 'lodash/throttle'
import { calculatePreviewScale } from '@goview/utils/previewScale.js'

type Scale = { width: number; height: number }
type Mode = 'fit' | 'scrollY' | 'scrollX' | 'full'

function useHostScale(mode: Mode, width: number, height: number, scaleDom: HTMLElement | null, callback?: (scale: Scale) => void) {
  const host = scaleDom?.closest('.go-preview') as HTMLElement | null
  const calcRate = () => {
    if (!scaleDom) return
    const rect = host?.getBoundingClientRect()
    const scale = calculatePreviewScale(mode, width, height, rect?.width || window.innerWidth, rect?.height || window.innerHeight)
    scaleDom.style.transform = `scale(${scale.width}, ${scale.height})`
    callback?.(scale)
  }
  const resize = throttle(calcRate, 100)
  let observer: ResizeObserver | undefined
  const windowResize = () => {
    window.addEventListener('resize', resize)
    if (host && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(resize)
      observer.observe(host)
    }
  }
  const unWindowResize = () => {
    window.removeEventListener('resize', resize)
    observer?.disconnect()
    resize.cancel()
  }
  return { calcRate, windowResize, unWindowResize }
}

export const usePreviewFitScale = (width: number, height: number, scaleDom: HTMLElement | null, callback?: (scale: Scale) => void) => useHostScale('fit', width, height, scaleDom, callback)
export const usePreviewScrollYScale = (width: number, height: number, scaleDom: HTMLElement | null, callback?: (scale: Scale) => void) => useHostScale('scrollY', width, height, scaleDom, callback)
export const usePreviewScrollXScale = (width: number, height: number, scaleDom: HTMLElement | null, callback?: (scale: Scale) => void) => useHostScale('scrollX', width, height, scaleDom, callback)
export const usePreviewFullScale = (width: number, height: number, scaleDom: HTMLElement | null, callback?: (scale: Scale) => void) => useHostScale('full', width, height, scaleDom, callback)
