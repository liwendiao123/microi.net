import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes, randomUUID, X509Certificate } from 'node:crypto'
import fs from 'node:fs/promises'
import https from 'node:https'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const [panelDll, openssl = 'openssl'] = process.argv.slice(2)
assert.ok(panelDll, 'Pass the compiled Microi.Panel.dll')
const scratchRoot = new URL('../../../.tmp/', import.meta.url)
await fs.mkdir(scratchRoot, { recursive: true })
const scratch = await fs.mkdtemp(fileURLToPath(new URL('workload-e2e-', scratchRoot)))
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 120000 }).trim()
const quietly = (command, args, env) => execFileSync(command, args, { env, stdio: 'ignore', timeout: 30000 })
const cleanup = []
const scope = `wld-${randomBytes(6).toString('hex')}`
const tenant = 'local-e2e'
const secret = () => randomBytes(32).toString('hex')
const digest = value => createHash('sha256').update(value, 'ascii').digest('hex')
const publisher = secret()
const caller = secret()
const panel = `${scope}-panel`
const stateVolume = `${scope}-state`
const pfx = path.join(scratch, 'fixture.pfx')
const key = path.join(scratch, 'fixture.key')
const cert = path.join(scratch, 'fixture.crt')
const passwordFile = path.join(scratch, 'pfx-password')
const envFile = path.join(scratch, 'panel.env')
const httpBase = process.env.MICROI_WORKLOAD_TEST_HTTP_BASE || 'python:3.13-alpine'
const grpcBase = process.env.MICROI_WORKLOAD_TEST_GRPC_BASE || 'node:22-alpine'
assert.ok([httpBase, grpcBase].every(base => /^[a-z0-9][a-z0-9./:_-]+$/u.test(base)))
let started = false

try {
  const pfxPassword = secret()
  quietly(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1',
    '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', key, '-out', cert])
  quietly(openssl, ['pkcs12', '-export', '-inkey', key, '-in', cert, '-out', pfx, '-passout', 'env:MICROI_FIXTURE_PFX'],
    { ...process.env, MICROI_FIXTURE_PFX: pfxPassword })
  await fs.writeFile(passwordFile, pfxPassword, { mode: 0o600 })
  await fs.writeFile(envFile, `OPS_ADMIN_USERNAME=fixture\nOPS_ADMIN_PASSWORD=${secret()}\nOPS_PUBLIC_URL=https://127.0.0.1\nOPS_TLS_CERTIFICATE_FILE=/fixture.pfx\nOPS_TLS_PASSWORD_FILE=/fixture-password\nOPS_WORKLOAD_HTTPS_URL=https://127.0.0.1:61891\n`, { mode: 0o600 })

  docker('volume', 'create', stateVolume)
  cleanup.push(() => docker('volume', 'rm', stateVolume))
  docker('run', '-d', '--name', panel, '--label', 'com.centurylinklabs.watchtower.enable=false',
    '--env-file', envFile, '-p', '127.0.0.1::8443', '-p', '127.0.0.1::8444', '-v', '/var/run/docker.sock:/var/run/docker.sock',
    '-v', `${stateVolume}:/microi/ops/data`, '-v', `${pfx}:/fixture.pfx:ro`, '-v', `${passwordFile}:/fixture-password:ro`,
    '-v', `${path.resolve(panelDll)}:/app/Microi.Panel.dll:ro`,
    process.env.MICROI_WORKLOAD_TEST_PANEL_IMAGE || 'microi-panel:java-release-v2.0.3')
  started = true
  cleanup.push(() => docker('rm', '-f', panel))
  const hostDirectory = JSON.parse(docker('inspect', panel))[0].Mounts.find(item => item.Destination === '/microi/ops/data').Source
  const base = `https://${docker('port', panel, '8443/tcp')}`
  const ca = await fs.readFile(cert)
  const workloadBase = `https://${docker('port', panel, '8444/tcp')}`
  function request(route, { headers, body, method = 'GET', origin = base, trust = ca } = {}) {
    return new Promise((resolve, reject) => {
      const req = https.request(new URL(route, origin), {
        method, headers: { ...headers, ...(body === undefined ? {} : { 'Content-Length': Buffer.byteLength(body) }) }, ca: trust,
      }, response => {
        const chunks = []
        response.on('data', chunk => chunks.push(chunk))
        response.on('end', () => {
          const text = Buffer.concat(chunks).toString()
          resolve({ status: response.statusCode, payload: text ? JSON.parse(text) : null })
        })
      })
      req.on('error', reject)
      req.setTimeout(55000, () => req.destroy(new Error('Fixture request timeout')))
      req.end(body)
    })
  }
  for (let attempt = 0; ; attempt++) {
    if ((await request('/health').catch(() => null))?.status === 200) break
    assert.ok(attempt < 30, 'Panel startup timed out')
    await delay(500)
  }
  docker('exec', panel, 'mkdir', '-m', '700', '/microi/ops/data/managed-java')
  const imageDir = path.join(scratch, 'image')
  await fs.mkdir(imageDir)
  await fs.copyFile(new URL('./fixture/workload-server.mjs', import.meta.url), path.join(imageDir, 'server.mjs'))
  await fs.copyFile(new URL('./fixture/workload-server.py', import.meta.url), path.join(imageDir, 'server.py'))
  const dockerfile = (protocol, version) => [
    ...(protocol === 'http'
      ? [`FROM ${httpBase}`, 'COPY server.py /server.py', 'ENTRYPOINT ["python","/server.py"]']
      : [`FROM ${grpcBase}`, 'COPY server.mjs /server.mjs', 'ENTRYPOINT ["node","/server.mjs"]']),
    `ENV WORKLOAD_VERSION=${version}`,
  ].join('\n')
  const image = (protocol, version) => {
    const tag = `${scope}-${protocol}:${version}`
    execFileSync('docker', ['build', '--provenance=false', '-q', '-t', tag, '-f', '-', imageDir], {
      input: dockerfile(protocol, version), timeout: 120000,
    })
    cleanup.unshift(() => {
      if (docker('image', 'ls', '-q', tag)) docker('image', 'rm', tag)
    })
    return { tag, id: docker('image', 'inspect', '--format', '{{.Id}}', tag) }
  }

  for (const protocol of ['http', 'grpc']) {
    const versions = protocol === 'grpc' ? ['1.0.1', '1.0.2', '1.0.3'] : ['1.0.1']
    const images = Object.fromEntries(versions.map(version => [version, image(protocol, version)]))
    const imageVersions = Object.fromEntries(Object.entries(images).map(([version, value]) => [version, value.id]))
    const archiveVersion = protocol === 'http' ? '1.0.1' : '1.0.2'
    const archived = images[archiveVersion]
    const archivePath = path.join(scratch, `${protocol}.tar`)
    docker('image', 'save', '--output', archivePath, archived.tag)
    docker('image', 'rm', archived.tag)
    const archiveBytes = await fs.readFile(archivePath)
    const registered = { ...imageVersions }
    delete registered[archiveVersion]
    cleanup.unshift(() => {
      if (docker('image', 'ls', '-q', '--no-trunc').split(/\r?\n/).includes(archived.id))
        docker('image', 'rm', archived.id)
    })
    const appKey = `${scope}-${protocol}`
    const network = docker('network', 'create', '--internal', '--label', `io.microi.panel.java.scope=${tenant}:${appKey}`, appKey)
    cleanup.push(() => docker('network', 'rm', network))
    cleanup.push(() => {
      for (const id of docker('ps', '-aq', '--filter', `label=io.microi.panel.java.application=${appKey}`,
        '--filter', `label=io.microi.panel.java.tenant=${tenant}`).split(/\r?\n/).filter(Boolean)) docker('rm', '-f', id)
    })
    docker('network', 'connect', network, panel)
    cleanup.push(() => docker('network', 'disconnect', network, panel))
    const configPath = path.join(scratch, `${appKey}.json`)
    await fs.writeFile(configPath, JSON.stringify({
      tenant, appKey, publisherKeySha256: digest(publisher), callerKeySha256: digest(caller),
      runtimeImage: '', networkId: network, hostDataDirectory: hostDirectory, controllerContainer: panel,
      imageVersions: registered, grpc: protocol === 'grpc', allowImageArchive: true, publicHttps: true,
      operations: { ping: { method: protocol === 'grpc' ? 'POST' : 'GET',
        path: protocol === 'grpc' ? '/greet.Greeter/SayHello' : '/ping', queryKeys: [] } },
    }))
    docker('cp', configPath, `${panel}:/microi/ops/data/managed-java/${tenant}.${appKey}.json`)
    docker('exec', panel, 'chmod', '600', `/microi/ops/data/managed-java/${tenant}.${appKey}.json`)
    const prefix = `/java-workload/v1/${tenant}/${appKey}`
    const send = (route, token, method, body, headers) =>
      request(prefix + route, { method, body, headers: { Authorization: `Bearer ${token}`, ...headers } })
    const publish = (version, generation, requestId = randomUUID(), body = version === archiveVersion ? archiveBytes : imageVersions[version]) =>
      send(`/publish/${version}`, publisher, 'POST', body, {
        'Content-Type': version === archiveVersion ? 'application/vnd.microi.image-tar' : 'application/vnd.microi.image-id',
        ...(version === archiveVersion ? { 'X-Microi-Image-Id': archived.id } : {}),
        'X-Microi-Artifact-Sha256': digest(body),
        'X-Microi-Source-Sha256': digest(`source-${version}`),
        'X-Microi-Request-Id': requestId,
        'X-Microi-Expected-Generation': String(generation),
      })
    assert.equal((await send('/status', caller)).status, 403)
    assert.equal((await publish('1.0.1', 0, randomUUID(), `sha256:${'f'.repeat(64)}`)).status, protocol === 'http' ? 400 : 409)
    const requestId = randomUUID()
    const first = await publish('1.0.1', 0, requestId)
    assert.equal(first.status, 200, JSON.stringify(first))
    assert.equal(first.payload.generation, 1)
    assert.deepEqual((await publish('1.0.1', 0, requestId)).payload, first.payload)
    const status = await send('/status', publisher)
    assert.equal(status.payload.runtimeStatus, 'Running')
    assert.equal(status.payload.active.imageId, imageVersions['1.0.1'])
    const tls = status.payload.publicHttps
    const leaf = new X509Certificate(tls.certificatePem)
    const externalPrefix = `/workload-https/v1/${tenant}/${appKey}`
    assert.equal(tls.readinessUrl, `https://127.0.0.1:61891${externalPrefix}/readyz`)
    assert.equal(createHash('sha256').update(leaf.raw).digest('hex'), tls.certificateSha256)
    assert.equal(leaf.checkIP('127.0.0.1'), '127.0.0.1')
    assert.equal(leaf.checkIP('127.0.0.2'), undefined)
    const direct = (route, options = {}) => request(route, { ...options, origin: workloadBase, trust: tls.certificatePem })
    const directReady = async version => {
      const readiness = await direct(`${externalPrefix}/readyz`)
      assert.equal(readiness.status, 200)
      assert.deepEqual(readiness.payload, { status: 'ready', version })
    }
    await directReady('1.0.1')
    assert.equal((await direct('/health')).status, 404)
    assert.equal((await direct(`${prefix}/status`, { headers: { Authorization: `Bearer ${publisher}` } })).status, 404)
    assert.equal((await request(`${externalPrefix}/readyz`)).status, 404)
    await assert.rejects(request(`${externalPrefix}/readyz`, { origin: workloadBase }))
    if (protocol === 'http') {
      assert.equal((await send('/invoke/ping', caller)).payload.version, '1.0.1')
      assert.equal((await direct(`${externalPrefix}/invoke/ping`)).status, 403)
      assert.equal((await direct(`${externalPrefix}/invoke/ping`, { headers: { Authorization: `Bearer ${caller}` } })).payload.version, '1.0.1')
    } else {
      const input = JSON.stringify({ messageBase64: Buffer.from([10, 3, 65, 100, 97]).toString('base64') })
      const invoke = () => send('/invoke/ping', caller, 'POST', input, { 'Content-Type': 'application/json' })
      const verify = async version => {
        const result = await invoke()
        assert.equal(result.status, 200, JSON.stringify(result))
        assert.equal(Buffer.from(result.payload.messageBase64, 'base64').subarray(2).toString(), `Hello Ada ${version}`)
      }
      await verify('1.0.1')
      assert.equal((await send('/invoke/not-registered', caller, 'POST', input)).status, 404)
      assert.equal((await publish('1.0.2', 0)).status, 409)
      assert.equal((await publish('1.0.2', 1)).payload.generation, 2)
      await verify('1.0.2')
      await directReady('1.0.2')
      assert.equal((await publish('1.0.3', 2)).status, 502)
      await verify('1.0.2')
      await directReady('1.0.2')
      assert.equal((await send('/rollback/2', publisher, 'POST')).payload.generation, 3)
      await verify('1.0.1')
      await directReady('1.0.1')
    }
    assert.equal(docker('image', 'ls', '-q', archived.tag), '', 'import must not restore repository tags from the archive')
    console.log(`${protocol}: isolated image activation, authorization, receipt, readiness and invocation passed`)
  }
} catch (error) {
  if (started) console.error(docker('logs', '--tail', '30', panel))
  throw error
} finally {
  for (const action of cleanup.reverse()) {
    try { action() } catch { process.exitCode = 1 }
  }
  assert.ok(path.resolve(scratch).startsWith(path.resolve(fileURLToPath(scratchRoot)) + path.sep))
  await fs.rm(scratch, { recursive: true, force: true })
}
