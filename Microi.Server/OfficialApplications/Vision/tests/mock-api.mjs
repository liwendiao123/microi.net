import { createServer } from 'node:http'

const port = Number(process.env.MICROI_VISION_MOCK_PORT || 4179)
const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19)
const pending = new Map()

const profile = {
  ProfileKey: 'default', Name: '默认识别策略', GeneralModelKey: 'dinov2-small-v1', FaceModelKey: 'arcface-r100-v1',
  GeneralThreshold: .82, FaceThreshold: .86, FrameIntervalMs: 1800, AiFallbackEnabled: 1,
  FaceAiFallbackEnabled: 1, AiModelName: 'MiniMax Vision', RetainInputDays: 7, RetainFaceInput: 0,
}

const dashboard = { SubjectCount: 128, SampleCount: 684, PendingCount: 1, TodayCount: 236 }
const subject = { Id: 'subject-carp', ObjectNo: 'SKU-10086', Name: '鲜活鲫鱼', CategoryId: 'fish', CategoryName: '水产 / 淡水鱼', ObjectType: 'Product', RecognitionMode: 'General', ReviewRequired: 0 }

function result(overrides = {}) {
  return {
    Id: 'result-1', RequestId: 'vision-demo-001', FrameId: '', Mode: 'General', Status: 'LocalMatched',
    MatchSource: 'Database', DatabaseMatched: true, AiPending: false,
    Subject: { Id: subject.Id, Name: subject.Name, CategoryId: subject.CategoryId, CategoryName: subject.CategoryName },
    LocalSimilarity: .946, Confidence: .946, Ai: null, ModelKey: 'dinov2-small-v1', ModelVersion: '1.0.0',
    QualityScore: .91, BackgroundTaskId: '', RequestedAt: now(), CompletedAt: now(), ElapsedMs: 42, ErrorMessage: '',
    ...overrides,
  }
}

const recent = [
  result(),
  result({ Id: 'result-2', RequestId: 'vision-demo-002', Status: 'AiMatched', MatchSource: 'AI', DatabaseMatched: false, Subject: null, LocalSimilarity: .47, Confidence: .89, Ai: { Label: '西红柿', Category: '蔬菜', Description: '画面中央为多个红色成熟番茄。', Candidates: [] }, ElapsedMs: 1260 }),
  result({ Id: 'result-3', RequestId: 'vision-demo-003', Mode: 'Face', Status: 'Unmatched', MatchSource: 'None', DatabaseMatched: false, Subject: null, LocalSimilarity: .51, Confidence: 0, Ai: null, ModelKey: 'arcface-r100-v1', ErrorMessage: '人脸 AI 回退需要本次明确知情同意。' }),
]

function parseBody(raw, contentType) {
  if (!raw) return {}
  try { return JSON.parse(raw) } catch {}
  if (String(contentType || '').includes('application/x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(raw))
  return {}
}

function send(response, status, body, headers = {}) {
  response.writeHead(status, {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type,authorization,token,osclient,did,apiengine',
    'access-control-expose-headers': 'authorization,token',
    'content-type': 'application/json; charset=utf-8',
    ...headers,
  })
  response.end(JSON.stringify(body))
}

createServer((request, response) => {
  if (request.method === 'OPTIONS') {
    response.writeHead(204, {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'content-type,authorization,token,osclient,did,apiengine',
    })
    response.end()
    return
  }
  let raw = ''
  request.on('data', chunk => { raw += chunk })
  request.on('end', () => {
    const url = new URL(request.url || '/', `http://127.0.0.1:${port}`)
    const body = parseBody(raw, request.headers['content-type'])
    if (url.pathname.includes('platform-sys-config')) return send(response, 200, { Code: 1, Data: { EnableCaptcha: 0 } })
    if (url.pathname.toLowerCase().includes('/api/sysuser/login')) {
      return send(response, 200, { Code: 1, Data: { Id: 'visual-tester', Account: 'visual.tester', Name: '视觉测试员' } }, { authorization: 'mock-visual-token' })
    }
    if (!url.pathname.includes('platform-vision-runtime')) return send(response, 404, { Code: 0, Msg: 'Mock route not found.' })
    const action = String(body.Action || 'Bootstrap').toLowerCase()
    if (action === 'bootstrap') return send(response, 200, { Code: 1, Data: { Profile: profile, Capabilities: { MaximumEncodedImageBytes: 16777216, MaximumFrameBatchSize: 8, MaximumCandidateCount: 2000, SupportedImageTypes: ['image/jpeg', 'image/png', 'image/webp'], Models: [] }, Dashboard: dashboard, Recent: recent } })
    if (action === 'subjects') return send(response, 200, { Code: 1, Data: [subject, { ...subject, Id: 'subject-employee', ObjectNo: 'EMP-001', Name: '已授权员工 A', CategoryId: 'employee', CategoryName: '人员 / 员工', ObjectType: 'Person', RecognitionMode: 'Face', ReviewRequired: 1 }] })
    if (action === 'dashboard') return send(response, 200, { Code: 1, Data: dashboard })
    if (action === 'recent') return send(response, 200, { Code: 1, Data: recent })
    if (action === 'enroll') return send(response, 200, { Code: 1, Data: { Id: 'sample-1', SampleNo: 'VS00000685', SubjectId: subject.Id, SubjectName: subject.Name, CategoryName: subject.CategoryName, Mode: body.Mode || 'General', ModelKey: 'dinov2-small-v1', ModelVersion: '1.0.0', QualityScore: .93, Status: 'Ready', Warnings: [] } })
    if (action === 'recognize') {
      const requestId = String(body.RequestId || 'vision-demo-new')
      if (String(body.FileName || '').toLowerCase().includes('unknown')) {
        const waiting = result({ RequestId: requestId, Status: 'AiPending', MatchSource: 'None', DatabaseMatched: false, AiPending: true, Subject: null, LocalSimilarity: .43, Confidence: 0, BackgroundTaskId: 'task-ai-1' })
        pending.set(requestId, String(body.FileName || '').toLowerCase().includes('tomato')
          ? { Label: '成熟番茄', Category: '蔬菜', Description: '画面中央为多枚成熟红色番茄。' }
          : { Label: '盒装鸡蛋', Category: '蛋品', Description: '画面中央为一盒浅色鸡蛋。' })
        return send(response, 200, { Code: 1, Data: waiting, Msg: '样本库未匹配，AI 模型正在异步识别。' })
      }
      return send(response, 200, { Code: 1, Data: result({ RequestId: requestId, Mode: body.Mode || 'General' }) })
    }
    if (action === 'result') {
      const requestId = String(body.RequestId || '')
      const expected = pending.get(requestId) || { Label: '无法判断', Category: '其它', Description: 'Mock 未配置该图片的预期标签。' }
      const completed = result({ RequestId: requestId, Status: 'AiMatched', MatchSource: 'AI', DatabaseMatched: false, AiPending: false, Subject: null, LocalSimilarity: .43, Confidence: .92, Ai: { ...expected, Candidates: [] }, ElapsedMs: 1480 })
      pending.delete(requestId)
      return send(response, 200, { Code: 1, Data: completed })
    }
    return send(response, 400, { Code: 0, Msg: `Unknown action: ${action}` })
  })
}).listen(port, '127.0.0.1', () => console.log(`Microi.Vision mock API: http://127.0.0.1:${port}`))
