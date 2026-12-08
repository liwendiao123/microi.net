const { createHash } = require('node:crypto');
const { writeFile } = require('node:fs/promises');
const { setTimeout: delay } = require('node:timers/promises');

async function installTracer() {
    const [version, checksum] = process.argv.slice(2);
    if (!/^\d+\.\d+\.\d+$/.test(version) || !/^[a-f0-9]{128}$/.test(checksum)) {
        throw new Error('Invalid .NET Tracer version or SHA-512');
    }
    const url = `https://github.com/DataDog/dd-trace-dotnet/releases/download/v${version}/datadog-dotnet-apm-${version}.tar.gz`;
    for (let attempt = 1; attempt <= 3; attempt++) {
        try {
            const response = await fetch(url, { signal: AbortSignal.timeout(120000) });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const archive = Buffer.from(await response.arrayBuffer());
            if (createHash('sha512').update(archive).digest('hex') !== checksum) {
                throw new Error('Archive SHA-512 mismatch');
            }
            await writeFile('/tmp/guance-tracer.tar.gz', archive, { flag: 'wx' });
            return;
        } catch (error) {
            if (attempt === 3) throw error;
            console.error(`.NET Tracer download attempt ${attempt} failed: ${error.message}`);
            await delay(2000);
        }
    }
}

installTracer().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
