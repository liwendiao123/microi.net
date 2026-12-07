const http = require('node:http');

const tracePaths = new Set(['/v0.3/traces', '/v0.4/traces']);
const probeUrl = 'http://guance-api:18080/guance-probe';
let accepted = false;
let probeSucceeded = false;
const agent = http.createServer((request, response) => {
    if (request.method === 'GET' && request.url === '/info') {
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ endpoints: ['/v0.4/traces'] }));
        return;
    }
    if (request.method !== 'POST' && request.method !== 'PUT') {
        response.writeHead(404).end();
        return;
    }
    if (!tracePaths.has(request.url)) {
        response.writeHead(404).end();
        return;
    }
    const chunks = [];
    let size = 0;
    request.on('data', chunk => {
        size += chunk.length;
        if (size > 1048576) request.destroy();
        else chunks.push(chunk);
    });
    request.on('end', () => {
        const body = Buffer.concat(chunks);
        const traces = Number(request.headers['x-datadog-trace-count']);
        if (traces > 0 && body.includes('guance-probe') && body.includes('aspnet_core.request')) {
            accepted = true;
            console.log(JSON.stringify({ endpoint: request.url, traces, size }));
        }
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end('{"rate_by_service":{}}');
    });
});

agent.listen(9529, '0.0.0.0', async () => {
    const deadline = Date.now() + 20000;
    try {
        while (!accepted && Date.now() < deadline) {
            try {
                const response = await fetch(probeUrl, { signal: AbortSignal.timeout(1000) });
                const text = await response.text();
                if (response.status === 200 && text === 'guance-ok') probeSucceeded = true;
            } catch {
                // Kestrel 和原生探针均在独立容器中启动，给启动和首批上报留出时间。
            }
            await new Promise(resolve => setTimeout(resolve, 350));
        }
        if (!accepted || !probeSucceeded) {
            console.error(probeSucceeded
                ? 'HTTP 请求成功，但接收端未收到 .NET 11 自动插桩链路。'
                : '隔离的 ASP.NET Core 探测请求失败。');
            process.exitCode = 1;
        }
    } finally {
        agent.closeAllConnections();
        agent.close();
    }
});
