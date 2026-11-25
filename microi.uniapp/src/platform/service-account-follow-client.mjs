// 首页核验走独立的只读请求。即使返回 401 或续签头，也只处理关注结果。
export function createServiceAccountFollowClient({ apiBase, osClient, apiEngineKey, getIdentity,
  getToken, getDid, login, request }) {
  let generation = 0
  const endpoint = String(apiBase || '').replace(/\/+$/, '')
  const configured = /^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(endpoint)
    && /^[a-z0-9-]{3,100}$/.test(apiEngineKey || '')

  return {
    async status() {
      const identity = getIdentity(), revision = generation
      if (!configured || !identity) return null
      const loginCode = await new Promise((resolve, reject) => login({
        timeout: 3000, success: result => resolve(result?.code), fail: reject
      }))
      if (generation !== revision || getIdentity() !== identity) return null
      if (typeof loginCode !== 'string' || !/^[a-zA-Z0-9_-]{8,512}$/.test(loginCode)) return null
      const token = getToken()
      if (!token) return null
      const did = getDid()
      const response = await new Promise((resolve, reject) => request({
        url: `${endpoint}/apiengine/${apiEngineKey}`, method: 'POST', timeout: 8500,
        header: { 'Content-Type': 'application/json', osclient: osClient, apiengine: '1',
          Authorization: `Bearer ${token}`, Token: token, ...(did ? { did } : {}) },
        data: { LoginCode: loginCode }, success: resolve, fail: reject
      }))
      if (generation !== revision || getIdentity() !== identity || response?.statusCode !== 200) return null
      return response.data?.Code === 1 ? response.data.Data : null
    },
    cancel() { generation++ }
  }
}
