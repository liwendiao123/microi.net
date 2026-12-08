import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync, readFileSync } from 'node:fs';
import http from 'node:http';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const binary = resolve(process.argv[2] ?? 'microi-disk-guard');
assert.equal(process.platform, 'linux');
assert.equal(process.getuid(), 0);
const home = mkdtempSync('/root/microi-guard-check.');
const state = '/var/lib/microi-disk-guard';
const runtime = '/run/microi-disk-guard';
const dockerSocket = '/var/run/docker.sock';
const controlSocket = `${runtime}/control.sock`;
const auditDirectory = `${state}/logs`;
let child;
let daemonOutput = '';
let expectedExit = false;
let checks = 0;
let ready;

function id(number) { return `sha256:${number.toString(16).padStart(64, '0')}`; }
function idleCounters() {
    const io = Object.fromEntries(readFileSync(`/proc/${child.pid}/io`, 'utf8').trim().split('\n')
        .map(row => row.split(': ')));
    const usage = readFileSync(`/proc/${child.pid}/stat`, 'utf8').split(') ').at(-1).split(' ');
    const resident = readFileSync(`/proc/${child.pid}/status`, 'utf8').match(/^VmRSS:\s+(\d+)/m);
    return { reads: Number(io.syscr), writes: Number(io.syscw), writtenBytes: Number(io.write_bytes),
        cpuTicks: Number(usage[11]) + Number(usage[12]), residentKiB: Number(resident?.[1]) };
}
function auditEvents() {
    return readdirSync(auditDirectory).filter(name => name.endsWith('.event.json')).map(name => {
        const entry = JSON.parse(readFileSync(join(auditDirectory, name), 'utf8'));
        assert.equal(name, `${entry.id}.event.json`);
        assert.equal(statSync(join(auditDirectory, name)).mode & 0o777, 0o600);
        return entry;
    });
}
function command(file, args, options = {}) {
    const result = spawnSync(file, args, { encoding: 'utf8', timeout: 15000, ...options });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
}
function equal(actual, expected) { assert.deepEqual(actual, expected); checks++; }
function check(value, message) { assert.ok(value, message); checks++; }
async function executeChild(args) {
    const process = spawn(binary, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    const messages = [];
    process.stderr.on('data', data => messages.push(data.toString()));
    const [status] = await once(process, 'exit');
    if (messages.length) console.log(messages.join('').trim());
    return status;
}
async function request(method, path, json, socketPath = controlSocket) {
    return new Promise((done, reject) => {
        const body = json === undefined ? null : Buffer.from(JSON.stringify(json));
        const headers = body ? { 'Content-Length': body.length, 'Content-Type': 'application/json' } : {};
        const client = http.request({ method, path, socketPath, headers, timeout: 6000 }, response => {
            const chunks = [];
            response.on('data', chunk => chunks.push(chunk));
            response.on('end', () => {
                try { done({ code: response.statusCode, data: JSON.parse(Buffer.concat(chunks)) }); }
                catch (error) { reject(error); }
            });
        });
        client.on('timeout', () => client.destroy(Error('Control response timed out')));
        client.on('error', reject);
        client.end(body);
    });
}
async function accepted(method, path, body) {
    const response = await request(method, path, body);
    equal(response.code, 200);
    return response.data;
}
async function until(read, predicate) {
    for (let attempt = 0; attempt < 100; attempt++) {
        const value = await read().catch(() => null);
        if (value && predicate(value)) return value;
        if (!expectedExit && child && (child.exitCode !== null || child.signalCode !== null))
            throw Error(`Daemon exited early: ${daemonOutput}`);
        await delay(100);
    }
    throw Error(`State did not converge: ${daemonOutput}`);
}

const images = new Map();
const repository = 'example.test/microi-api';
for (let number = 1; number <= 9; number++) {
    const identity = id(number);
    images.set(identity, { Id: identity, RepoTags: [`${repository}:v${number}`],
        RepoDigests: [`${repository}@${identity}`], Size: number * 100, Created: number });
}
images.get(id(1)).RepoTags.push('elsewhere.test/shared:v1');
images.get(id(8)).RepoTags.push(`${repository}:shared`);
images.set(id(20), { Id: id(20), RepoTags: ['example.test/mysql:8'], RepoDigests: [], Size: 2000, Created: 1 });
let engine = 'isolated-host-disk-guard-engine';
const deletes = [];
let volumeReads = 0;
let imageLists = 0;
const volumes = ['mysql-users', 'redis-users'];
const containers = [{ ImageID: id(9) }, { ImageID: id(2), State: 'exited' }, { ImageID: id(20) }];
function inspectContainer(name) {
    if (name === 'app-api') return { Name: '/app-api', Image: id(9),
        Config: { Image: `${repository}:v9`, Labels: { 'com.docker.compose.project': 'app' } },
        State: { Running: true }, Mounts: [] };
    if (name === 'db') return { Name: '/db', Image: id(20), Config: { Image: 'example.test/mysql:8' },
        State: { Running: true }, Mounts: [{ Type: 'bind', Source: home, RW: true }, { Type: 'bind', Source: dockerSocket, RW: true }] };
    return null;
}

const docker = http.createServer((incoming, response) => {
    const path = incoming.url.replace(/^\/v1\.\d+/, '');
    const write = (data, status = 200) => {
        response.writeHead(status, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify(data));
    };
    if (path === '/version') return write({ ApiVersion: '1.45', Os: 'linux' });
    if (path === '/info') return write({ ID: engine, DockerRootDir: home });
    if (path === '/images/json?all=1') { imageLists++; return write([...images.values()]); }
    if (path === '/containers/json?all=1') return write(containers);
    if (path === '/volumes') { volumeReads++; return write({ Volumes: volumes.map(Name => ({ Name })) }); }
    if (path.startsWith('/containers/') && path.endsWith('/json')) {
        const result = inspectContainer(decodeURIComponent(path.split('/')[2]));
        return write(result, result ? 200 : 404);
    }
    if (path.startsWith('/images/')) {
        const image = decodeURIComponent(path.split('/')[2].split('?')[0]);
        if (incoming.method === 'DELETE') {
            if (!path.endsWith('?force=0&noprune=1') || image !== id(7) || containers.some(item => item.ImageID === image))
                return write({}, 409);
            deletes.push({ image, url: path });
            images.delete(image);
            return write([{ Deleted: image }]);
        }
        const result = images.get(image);
        return write(result ?? null, result ? 200 : 404);
    }
    return write(null, 404);
});

function seedOldLedger() {
    const history = [
        { id: id(9), verification: 'observed', observedAt: 100 },
        { id: id(5), verification: 'observed', observedAt: 90 },
        { id: id(4), verification: 'observed', observedAt: 80 },
        { id: id(3), verification: 'verified', observedAt: 70 },
    ];
    const settings = {
        engine, policy: { enabled: false, warningPercent: 85, pausePercent: 90, minimumFreeGiB: 1, inodeWarningPercent: 85,
            inodePausePercent: 90, idleDays: 7, rollbackVersions: 2, cleanupHour: 3, utcOffsetMinutes: 480, revision: 'old-policy' },
        registrations: { 'app-api': { name: 'app-api', role: 'api', repository, composeProject: 'app', initialImage: id(9),
            enrolledAt: 80, history, baselineRollback: [id(8), id(7)] } },
        leases: { 'kept-task': { id: 'kept-task', images: [id(6)], createdAt: 90 } },
        prepared: {}, lastCleanupDay: '2026-12-01',
    };
    const literal = value => "'" + value.replaceAll("'", "''") + "'";
    const sql = [
        'CREATE TABLE settings (key TEXT PRIMARY KEY, body TEXT NOT NULL);',
        'CREATE TABLE images (id TEXT PRIMARY KEY, body TEXT NOT NULL);',
        'CREATE TABLE jobs (id TEXT PRIMARY KEY, request TEXT UNIQUE NOT NULL, body TEXT NOT NULL);',
        ...Object.entries(settings).map(([key, value]) => `INSERT INTO settings VALUES(${literal(key)}, ${literal(JSON.stringify(value))});`),
        ...[1, 2, 3, 4, 5, 6, 7, 8].map(number => `INSERT INTO images VALUES('${id(number)}', ${literal(JSON.stringify({
            id: id(number), repository, firstSeen: 99, unusedSince: 100,
        }))});`),
        `INSERT INTO jobs VALUES('old-job', 'old-request', ${literal(JSON.stringify({ id: 'old-job', requestId: 'old-request',
            state: 'Running', inFlight: id(6), deleted: [], skipped: [], fingerprint: 'old-view' }))});`,
    ].join('\n');
    command('sqlite3', [`${state}/maintenance.sqlite3`], { input: sql });
    chmodSync(`${state}/maintenance.sqlite3`, 0o600);
}

async function stopService() {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    expectedExit = true;
    const exit = once(child, 'exit');
    child.kill('SIGTERM');
    const [status] = await exit;
    equal(status, 0);
}

async function startService() {
    expectedExit = false;
    const hash = command('sha256sum', [binary]).split(' ')[0];
    writeFileSync('/opt/microi-disk-guard/installed.service',
        `ExecStart=/opt/microi-disk-guard/releases/${hash}/microi-disk-guard serve\n`, { mode: 0o600 });
    daemonOutput = '';
    child = spawn(binary, ['serve'], { stdio: ['ignore', 'pipe', 'pipe'] });
    child.stderr.on('data', data => { daemonOutput += data.toString(); });
    ready = await until(() => request('GET', '/status'), result => result.code === 200 && result.data.monitoringFresh);
    equal(ready.data.sourceHash, hash);
    check(command(binary, ['ready', '--expect-sha256', hash]).includes('"runtime":"dotnet"'));
}

async function activationFixture(activateScript) {
    const shim = join(home, 'systemd-fixture');
    mkdirSync(shim);
    const runner = join(shim, 'run-state');
    const serviceLog = join(shim, 'events');
    const unit = '/etc/systemd/system/microi-disk-guard.service';
    const base = '/opt/microi-disk-guard';
    const oldRelease = `${base}/releases/${'a'.repeat(64)}`;
    const oldDaemon = `${oldRelease}/daemon.py`;
    const sha = command('sha256sum', [binary]).split(' ')[0];
    const original = '# isolated previous unit\n';
    writeFileSync(join(shim, 'cat'), `#!/bin/sh\nif [ "$1" = /proc/1/comm ]; then echo systemd; else exec /usr/bin/cat "$@"; fi\n`, { mode: 0o700 });
    writeFileSync(join(shim, 'systemd-analyze'), `#!/bin/sh\n[ "$1" = verify ] && [ -f "$2" ]\n`, { mode: 0o700 });
    writeFileSync(join(shim, 'systemctl'), `#!/bin/sh
printf '%s\\n' "$*" >> '${serviceLog}'
case "$1" in
  --version) echo "systemd \${GUARD_SYSTEMD_FIXTURE_VERSION:-252}" ;;
  show) echo DropInPaths= ;;
  is-active) cat '${runner}'; [ "$(cat '${runner}')" = active ] ;;
  is-enabled) echo disabled; exit 1 ;;
  restart|start) printf 'active\\n' > '${runner}' ;;
  stop) printf 'inactive\\n' > '${runner}' ;;
  daemon-reload|enable|disable) exit 0 ;;
  *) exit 1 ;;
esac
`, { mode: 0o700 });
    writeFileSync(join(shim, 'seq'), '#!/bin/sh\nprintf "1\\n"\n', { mode: 0o700 });
    writeFileSync(join(shim, 'sleep'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
    const owned = join(shim, 'candidate');
    writeFileSync(owned, readFileSync(binary), { mode: 0o700 });
    mkdirSync(oldRelease, { recursive: true, mode: 0o700 });
    writeFileSync(oldDaemon, '# previous release identity\n', { mode: 0o600 });
    const oldHash = command('sha256sum', [oldDaemon]).split(' ')[0];
    command('mv', [oldRelease, `${base}/releases/${oldHash}`]);
    command('ln', ['-s', `${base}/releases/${oldHash}`, `${base}/current`]);
    writeFileSync(unit, original, { mode: 0o644 });
    writeFileSync(`${base}/installed.service`, original, { mode: 0o600 });
    writeFileSync(runner, 'active\n');
    const originalPolicy = command('sqlite3', [`${state}/maintenance.sqlite3`, "SELECT body FROM settings WHERE key='policy';"]);
    const launch = env => {
        const result = spawnSync('bash', [activateScript, '--binary', owned, '--sha256', sha], {
            encoding: 'utf8', timeout: 60000, env: { ...process.env, PATH: `${shim}:${process.env.PATH}`, ...env },
        });
        assert.ifError(result.error);
        return result;
    };
    const aborted = launch({});
    equal(aborted.status, 1);
    equal(readFileSync(unit, 'utf8'), original);
    equal(command('readlink', [`${base}/current`]), `${base}/releases/${oldHash}`);
    check(readFileSync(serviceLog, 'utf8').includes('start microi-disk-guard.service'));
    equal(command('sqlite3', [`${state}/maintenance.sqlite3`, "SELECT body FROM settings WHERE key='policy';"]), originalPolicy);

    writeFileSync(runner, 'inactive\n');
    const inactive = launch({ GUARD_SYSTEMD_FIXTURE_VERSION: '219' });
    assert.equal(inactive.status, 0, inactive.stderr);
    check(inactive.stdout.includes('保留原服务的停用状态'));
    check(readFileSync(unit, 'utf8').includes('ReadWriteDirectories=/run/microi-disk-guard /var/lib/microi-disk-guard'));
    check(readFileSync(unit, 'utf8').includes(`ExecStart=${base}/releases/${sha}/microi-disk-guard serve`));
    check(readFileSync('/etc/systemd/system/microi-disk-guard-runtime.service', 'utf8').includes('Type=oneshot'));
    equal(readFileSync(runner, 'utf8'), 'inactive\n');
    const repeat = launch({ GUARD_SYSTEMD_FIXTURE_VERSION: '219' });
    assert.equal(repeat.status, 0, repeat.stderr);
    check(repeat.stdout.includes('相同 .NET 发行'));
}

try {
    for (const path of [state, runtime, dockerSocket, '/opt/microi-disk-guard']) assert.ok(!existsSync(path), `Requires isolated fixture, found ${path}`);
    mkdirSync(state, { mode: 0o700 });
    mkdirSync(runtime, { mode: 0o700 });
    mkdirSync('/opt/microi-disk-guard', { mode: 0o700 });
    seedOldLedger();
    await new Promise((done, reject) => { docker.once('error', reject); docker.listen(dockerSocket, done); });
    await startService();
    equal(ready.data.policy.revision, 'old-policy');
    equal(ready.data.policy.enabled, false);
    equal(ready.data.jobs.find(job => job.id === 'old-job').state, 'NeedsReview');
    equal(ready.data.jobs.find(job => job.id === 'old-job').inFlight, id(6));
    equal(ready.data.leases[0].id, 'kept-task');
    const idleBaseline = imageLists;
    const idleBefore = idleCounters();
    await delay(6000);
    const idleAfter = idleCounters();
    equal(imageLists, idleBaseline);
    console.log(JSON.stringify({ idleSeconds: 6, readCalls: idleAfter.reads - idleBefore.reads,
        writeCalls: idleAfter.writes - idleBefore.writes, writeBytes: idleAfter.writtenBytes - idleBefore.writtenBytes,
        cpuTicks: idleAfter.cpuTicks - idleBefore.cpuTicks, residentKiB: idleAfter.residentKiB }));
    const initial = await accepted('GET', '/preview');
    equal(initial.images.filter(item => item.eligible).map(item => item.id), [id(7)]);
    check(initial.images.find(item => item.id === id(2)).reason.includes('容器引用'));
    equal((await request('POST', '/enroll', { name: 'app-api', role: 'api', expectedRepository: 'outside.test/api' })).code, 409);
    await accepted('POST', '/enroll', { name: 'db', role: 'data', expectedRepository: '' });
    const afterEnrollment = await accepted('GET', '/preview');
    check(!afterEnrollment.capacity.disks.some(disk => disk.path === dockerSocket));
    check(afterEnrollment.capacity.disks.some(disk => disk.path === home));
    check(!afterEnrollment.images.some(item => item.id === id(20)));
    const blocked = await request('POST', '/preflight', { operationId: 'huge-operation', images: [], requiredBytes: 10 * 1024 ** 4 });
    equal(blocked.code, 409);
    check((await accepted('GET', '/status')).leases.some(lease => lease.id === 'huge-operation'));
    equal((await request('PUT', '/policy', { expectedRevision: 'stale', policy: Object.assign({}, ready.data.policy, { revision: undefined }) })).code, 409);
    equal((await request('POST', '/prepared', { operationId: 'kept-task', images: [{ name: 'db', imageId: id(20) }] })).code, 409);
    check((await accepted('GET', '/status')).leases.some(lease => lease.id === 'kept-task'));

    const locker = spawn('flock', ['-x', `${state}/mutation.lock`, 'sh', '-c', 'echo locked; cat >/dev/null'], { stdio: ['pipe', 'pipe', 'ignore'] });
    const released = once(locker, 'exit');
    try {
        await once(locker.stdout, 'data');
        equal((await request('GET', '/preview')).code, 409);
        equal(spawnSync(binary, ['check-idle']).status, 1);
        await accepted('GET', '/status');
    } finally { locker.stdin.end(); await released; }

    const preview = await accepted('GET', '/preview');
    const response = await accepted('POST', '/run', { requestId: 'one-cleanup', fingerprint: preview.fingerprint, confirm: '安全清理' });
    const finished = await until(() => request('GET', '/status'), result => result.data.jobs.some(job => job.id === response.id && job.state === 'Succeeded'));
    const receipt = finished.data.jobs.find(job => job.id === response.id);
    equal(receipt.deleted.map(item => item.id), [id(7)]);
    equal(receipt.volumeListUnchanged, true);
    equal(receipt.volumeDeletionAttempted, false);
    equal(deletes.length, 1);
    check(volumeReads >= 2);
    await until(async () => spawnSync(binary, ['check-idle']).status === 0, Boolean);
    const replay = await accepted('POST', '/run', { requestId: 'one-cleanup', fingerprint: preview.fingerprint, confirm: '安全清理' });
    equal(replay.id, receipt.id);
    equal(deletes.length, 1);
    equal((await request('POST', '/run', { requestId: 'one-cleanup', fingerprint: 'changed', confirm: '安全清理' })).code, 409);
    const auditReceipt = await until(async () => auditEvents().find(entry =>
        entry.action === 'CleanupFinished' && entry.target === receipt.id), Boolean);
    equal(auditReceipt.schema, 1);
    equal(auditReceipt.success, true);
    equal(auditReceipt.details.removedImages.map(item => item.id), [id(7)]);
    equal(auditEvents().filter(entry => entry.action === 'CleanupQueued' && entry.target === receipt.id).length, 1);
    check(auditEvents().some(entry => entry.action === 'UpdateBlocked' && entry.target === 'huge-operation' && !entry.success));
    check(auditEvents().some(entry => entry.action === 'CleanupFinished' && entry.target === 'old-job' && !entry.success));
    equal((await request('POST', '/guarded', { command: 'true' })).code, 404);
    equal(await executeChild(['guarded', '--operation', 'local-probe', '--required-bytes', '0', '--', 'sh', '-c', 'exit 19']), 19);
    check((await accepted('GET', '/status')).leases.some(lease => lease.id === 'local-probe'));
    equal(await executeChild(['guarded', '--operation', 'local-success', '--required-bytes', '0', '--', 'true']), 0);
    check(!(await accepted('GET', '/status')).leases.some(lease => lease.id === 'local-success'));
    engine = 'different-engine';
    equal((await request('GET', '/preview')).code, 409);
    equal(deletes.length, 1);
    engine = 'isolated-host-disk-guard-engine';
    await stopService();
    await startService();
    equal(ready.data.policy.revision, 'old-policy');
    check(ready.data.leases.some(lease => lease.id === 'kept-task'));
    check(ready.data.jobs.some(job => job.id === receipt.id && job.state === 'Succeeded'));
    equal(auditEvents().filter(entry => entry.target === receipt.id && entry.action === 'CleanupFinished'), [auditReceipt]);
    equal(command('sqlite3', [`${state}/maintenance.sqlite3`, "SELECT body FROM settings WHERE key='lastCleanupDay';"]), '"2026-12-01"');
    equal(command('sqlite3', [`${state}/maintenance.sqlite3`, 'PRAGMA quick_check;']), 'ok');
    check(readFileSync(`${state}/emergency.reserve`).subarray(0, 27).toString().startsWith('MICROI_DISK_GUARD_RESERVE'));
    equal(volumes, ['mysql-users', 'redis-users']);
    await stopService();
    rmSync('/opt/microi-disk-guard/installed.service');
    await activationFixture('/candidate/install.sh');
    console.log(`All ${checks} host disk guard Linux checks passed`);
} finally {
    await stopService();
    docker.close();
    rmSync(home, { recursive: true, force: true });
}
