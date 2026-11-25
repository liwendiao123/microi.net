import http from 'node:http'
import { fileURLToPath } from 'node:url'
import grpc from '@grpc/grpc-js'
import protoLoader from '@grpc/proto-loader'

const endpoint = new URL(process.env.MICROI_GRPC_URL || 'http://127.0.0.1:5082')
const proto = fileURLToPath(new URL('../proto/microi_form_engine.proto', import.meta.url))
const services = grpc.loadPackageDefinition(protoLoader.loadSync(proto)).microi.formengine.v1
const target = `${endpoint.hostname}:${endpoint.port || (endpoint.protocol === 'https:' ? 443 : 80)}`
const credentials = endpoint.protocol === 'https:' ? grpc.credentials.createSsl() : grpc.credentials.createInsecure()
const routes = {
  form: { client: new services.FormEngine(target, credentials), operations: ['GetFormData', 'GetTableData', 'GetTableDataCount', 'AddFormData', 'UptFormData', 'DelFormData'] },
  engine: { client: new services.ApiEngine(target, credentials), operations: ['Invoke', 'Login', 'RefreshToken', 'Logout'] },
  controller: { client: new services.Controller(target, credentials), operations: ['Invoke'] },
}

http.createServer(async (request, response) => {
  response.setHeader('Content-Type', 'application/json')
  if (request.method === 'GET' && request.url === '/readyz') return response.end('{"status":"ready"}')
  const [, group, operation] = request.url.split('/')
  const handler = Object.hasOwn(routes, group) ? routes[group] : null
  if (request.method !== 'POST' || request.url !== `/${group}/${operation}` || !handler?.operations.includes(operation)) {
    response.statusCode = 404
    return response.end('{}')
  }
  const metadata = new grpc.Metadata()
  for (const header of ['authorization', 'osclient', 'did', 'lang']) {
    if (typeof request.headers[header] === 'string') metadata.set(header, request.headers[header])
  }
  let length = 0
  const chunks = []
  for await (const chunk of request) {
    length += chunk.length
    if (length > 1024 * 1024) {
      response.statusCode = 413
      return response.end('{}')
    }
    chunks.push(chunk)
  }
  const body = Buffer.concat(chunks).toString('utf8')
  let payload
  try {
    payload = operation === 'Invoke' ? JSON.parse(body) : { json: body }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new TypeError()
  } catch {
    response.statusCode = 400
    return response.end('{"error":"Invalid route request"}')
  }
  const call = handler.client[operation](payload, metadata,
    { deadline: Date.now() + 10000 }, (error, reply) => {
      if (error) {
        response.statusCode = 502
        return response.end(JSON.stringify({ grpcStatus: error.code }))
      }
      if (reply.httpStatus === 204) response.statusCode = 204
      response.end(reply.json)
    })
  call.on('metadata', headers => {
    const renewed = headers.get('authorization')[0]
    if (typeof renewed === 'string') response.setHeader('authorization', renewed)
  })
  response.on('close', () => {
    if (!response.writableFinished) call.cancel()
  })
}).listen(Number(process.env.DEMO_PORT || 8081), '127.0.0.1')
