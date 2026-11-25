import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const source = path.resolve(fileURLToPath(new URL('..', import.meta.url)))
const area = path.resolve(process.argv[2])
const prefix = `microi-grpc-fixture-${randomBytes(6).toString('hex')}`
const port = Number(process.argv[3] || 49282)
const children = []
const containers = []
const tests = []
const dotnetArtifact = project => path.join(area, 'fixtures', 'bin', project, 'release', `${project}.dll`)
const ca = path.join(area, 'fixture-ca.pem')
const run = (command, args, env = process.env) => {
  const child = spawn(command, args, { stdio: 'inherit', env: { ...env, Logging__LogLevel__Default: 'Warning' }, windowsHide: true })
  children.push(child)
  return child
}
const addLocal = (language, offset, command, args, env = {}) => {
  run(command, args, { ...process.env, MICROI_GRPC_URL: `http://127.0.0.1:${port}`, DEMO_PORT: String(port + offset), ...env })
  tests.push(`${language}=http://127.0.0.1:${port + offset}`)
}
const addContainer = (language, offset, volumes, environment, image, args) => {
  const name = `${prefix}-${language}`
  execFileSync('docker', ['run', '--rm', '-d', '--name', name, '--label', `io.microi.fixture=${prefix}`,
    '-p', `127.0.0.1:${port + offset}:8081`,
    '-e', `MICROI_GRPC_URL=https://${process.env.MICROI_FIXTURE_DOCKER_HOST || 'host.docker.internal'}:${port + 1}`,
    '-e', 'MICROI_GRPC_CA_FILE=/fixture/fixture-ca.pem', '-v', `${ca}:/fixture/fixture-ca.pem:ro`,
    ...volumes.flatMap(value => ['-v', value]), ...environment.flatMap(value => ['-e', value]), image, ...args],
  { stdio: 'inherit' })
  containers.push(name)
  tests.push(`${language}=http://127.0.0.1:${port + offset}`)
}

try {
  await fs.rm(ca, { force: true })
  run('dotnet', [dotnetArtifact('Fixture'), `--FixturePort=${port}`, `--FixtureTlsPort=${port + 1}`, `--FixtureCertificate=${ca}`])
  for (let attempts = 0; ; attempts++) {
    if (await fs.stat(ca).catch(() => null)) break
    if (attempts >= 80) throw new Error('Test certificate was not generated')
    await new Promise(resolve => setTimeout(resolve, 125))
  }
  addLocal('dotnet', 2, 'dotnet', [dotnetArtifact('Demo')])
  addLocal('nodejs', 3, process.execPath, [path.join(area, 'node', 'nodejs', 'server.mjs')])
  const python = process.platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python']
  addLocal('python', 4, path.join(area, 'py-env', ...python), [path.join(source, 'python', 'server.py')],
    { PYTHONPATH: path.join(area, 'python'), PYTHONDONTWRITEBYTECODE: '1' })
  addContainer('php', 5, [`${path.join(source, 'php')}:/demo:ro`], [], 'php:8.4-cli-alpine',
    ['php', '-S', '0.0.0.0:8081', '/demo/router.php'])
  addContainer('java', 6, [`${path.join(area, 'java')}:/demo:ro`], ['DEMO_BIND=0.0.0.0'], 'maven:3.9-eclipse-temurin-21',
    ['java', '-jar', '/demo/formengine-grpc-demo-1.0.0.jar'])
  execFileSync(process.execPath, [path.join(source, 'tests', 'check-demos.mjs'), ...tests], { stdio: 'inherit' })
} catch (error) {
  for (const name of containers) {
    try { execFileSync('docker', ['logs', '--tail', '15', name], { stdio: 'inherit' }) } catch {}
  }
  throw error
} finally {
  for (const name of containers) {
    try { execFileSync('docker', ['stop', '-t', '1', name], { stdio: 'ignore' }) } catch {}
  }
  await Promise.all(children.map(async child => {
    if (child.exitCode !== null || child.signalCode !== null) return
    const closed = once(child, 'close')
    child.kill()
    await closed
  }))
  await fs.rm(ca, { force: true })
}
