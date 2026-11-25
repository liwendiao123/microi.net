import http2 from 'node:http2'

const { WORKLOAD_VERSION: version } = process.env
{
  http2.createServer().on('stream', (stream, headers) => {
    const method = headers[':path']
    const chunks = []
    stream.on('data', chunk => chunks.push(chunk))
    stream.on('end', () => {
      const input = Buffer.concat(chunks)
      const valid = input.length >= 5 && input[0] === 0 && input.readUInt32BE(1) === input.length - 5
      let reply = Buffer.alloc(0)
      let status = '12'
      if (valid && method === '/grpc.health.v1.Health/Check') {
        reply = Buffer.from([8, version === '1.0.3' ? 2 : 1])
        status = '0'
      } else if (valid && method === '/greet.Greeter/SayHello' && input[5] === 10 && input[6] === input.length - 7) {
        const rendered = Buffer.from(`Hello ${input.subarray(7).toString('utf8')} ${version}`)
        reply = Buffer.concat([Buffer.from([10, rendered.length]), rendered])
        status = '0'
      }
      const frame = Buffer.alloc(5 + reply.length)
      frame.writeUInt32BE(reply.length, 1)
      reply.copy(frame, 5)
      stream.respond({ ':status': 200, 'content-type': 'application/grpc' }, { waitForTrailers: true })
      stream.once('wantTrailers', () => stream.sendTrailers({ 'grpc-status': status }))
      stream.end(status === '0' ? frame : undefined)
    })
  }).listen(8080, '0.0.0.0')
}
