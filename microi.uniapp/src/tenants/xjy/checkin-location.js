import { requestMapPosition, validMapCoordinates } from '@/platform/location.js'
import { getToken, getUser } from '@/utils/request.js'

const MAX_FAST_ACCURACY_METERS = 50
const PREPARATION_TTL_MS = 8000
const AUTH_CHECK_TIMEOUT_MS = 600
const ORDINARY_FIX_TIMEOUT_MS = 1500
let nextPreparationId = 0
let pendingPreparation = null

function requestOrdinaryPosition(timeoutMs) {
  return new Promise((resolve) => {
    const timeout = timeoutMs ? setTimeout(() => finish({}), timeoutMs) : null
    function finish(result) {
      clearTimeout(timeout)
      resolve(result)
    }
    try {
      uni.getLocation({
        type: 'gcj02',
        isHighAccuracy: false,
        success: (position) => finish({ position }),
        fail: (error) => finish({ error })
      })
    } catch (error) {
      finish({ error })
    }
  })
}

function hasSameSession(preparation) {
  return !preparation.cancelled && preparation.token === getToken() && preparation.userId === getUser()?.Id
}

function prepareOrdinaryPosition(preparation) {
  return new Promise((resolve) => {
    const timeout = setTimeout(() => finish(), AUTH_CHECK_TIMEOUT_MS)
    let settled = false
    function finish(authorized = false) {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      // 首次授权留在打卡页处理，导航失败或账号变化时不再从来源页发起定位。
      resolve(authorized && hasSameSession(preparation)
        ? requestOrdinaryPosition(ORDINARY_FIX_TIMEOUT_MS) : null)
    }
    try {
      uni.getSetting({
        success: (result) => finish(result.authSetting?.['scope.userLocation'] === true),
        fail: () => finish()
      })
    } catch {
      finish()
    }
  })
}

export function navigateToVisitCheckin(options) {
  const token = getToken()
  const userId = token && getUser()?.Id
  if (!userId || typeof uni.getSetting !== 'function') return uni.navigateTo(options)

  if (pendingPreparation) pendingPreparation.cancelled = true
  const preparation = {
    id: String(++nextPreparationId),
    token,
    userId,
    expiresAt: Date.now() + PREPARATION_TTL_MS,
    cancelled: false
  }
  pendingPreparation = preparation
  preparation.result = prepareOrdinaryPosition(preparation)
  const fail = (error) => {
    preparation.cancelled = true
    if (pendingPreparation === preparation) pendingPreparation = null
    options.fail?.(error)
  }
  try {
    const separator = options.url.includes('?') ? '&' : '?'
    // 只传一次性请求编号。坐标留在内存，接收页只能在同一登录会话消费。
    return uni.navigateTo({
      ...options,
      url: `${options.url}${separator}locationRequest=${preparation.id}`,
      fail
    })
  } catch (error) {
    fail(error)
    throw error
  }
}

async function takePreparedPosition(preparationId) {
  const preparation = pendingPreparation
  if (!preparationId || preparation?.id !== preparationId) return null
  pendingPreparation = null
  if (Date.now() >= preparation.expiresAt || !hasSameSession(preparation)) {
    preparation.cancelled = true
    return null
  }
  const result = await preparation.result
  return Date.now() < preparation.expiresAt && hasSameSession(preparation) ? result : null
}

export async function requestVisitCheckinPosition({ preparationId, onPreview, isCurrent }) {
  const prepared = await takePreparedPosition(preparationId)
  if (!isCurrent()) return null
  const { position, error } = prepared || await requestOrdinaryPosition()
  if (!isCurrent()) return null

  if (validMapCoordinates(position?.latitude, position?.longitude)) {
    const accuracy = position.horizontalAccuracy
    if (Number.isFinite(accuracy) && accuracy > 0 && accuracy <= MAX_FAST_ACCURACY_METERS) return position
    onPreview(position)
  }
  // 对已拒绝的授权保留原错误，避免再调用一次定位。精度不足或其他失败沿用高精度定位。
  if (/auth deny|auth denied|unauthori[sz]ed|permission denied|privacy/i.test(String(error?.errMsg || error?.message || ''))) {
    throw error
  }
  return requestMapPosition((options) => uni.getLocation(options))
}
