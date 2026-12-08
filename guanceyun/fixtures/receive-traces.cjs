const http = require('node:http');
const { setTimeout: delay } = require('node:timers/promises');

const tracePaths = new Set(['/v0.3/traces', '/v0.4/traces']);
let evidence;
const receiver = http.createServer((request, response) => {
    if (request.method === 'GET' && request.url === '/info') {
        return response.writeHead(200, { 'Content-Type': 'application/json' })
            .end('{"endpoints":["/v0.4/traces"]}');
    }
    if (!tracePaths.has(request.url) || !['POST', 'PUT'].includes(request.method)) {
        return response.writeHead(404).end();
    }
    const chunks = [];
    let bytes = 0;
    request.on('data', chunk => {
        bytes += chunk.length;
        if (bytes > 1048576) request.destroy();
        else chunks.push(chunk);
    });
    request.on('end', () => {
        const payload = Buffer.concat(chunks);
        const traces = Number(request.headers['x-datadog-trace-count']);
        if (traces > 0 && payload.includes('guance-probe') && payload.includes('aspnet_core.request')) {
            evidence = { endpoint: request.url, traces, bytes };
        }
        response.writeHead(200, { 'Content-Type': 'application/json' }).end('{"rate_by_service":{}}');
    });
});

receiver.listen(9529, '0.0.0.0', async () => {
    const deadline = Date.now() + 20000;
    let httpPassed = false;
    try {
        while (Date.now() < deadline && !evidence) {
            try {
                const response = await fetch('http://guance-api:18080/guance-probe', {
                    signal: AbortSignal.timeout(1000),
                });
                if (response.ok && await response.text() === 'guance-ok') httpPassed = true;
            } catch {
                // 等待隔离容器的 Kestrel 就绪，且给 Tracer 首批上报留出时间。
            }
            await delay(350);
        }
        if (!httpPassed || !evidence) throw new Error('隔离接收端未收到 .NET ASP.NET Core 自动插桩链路');
        console.log(JSON.stringify(evidence));
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    } finally {
        receiver.closeAllConnections();
        receiver.close();
    }
});
