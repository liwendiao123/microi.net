import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import test from 'node:test';

const source = readFileSync(new URL('../../../数据库、案例、文档、资料/install-microi.sh', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const checker = source.match(/^check_port_in_use\(\) \{[\s\S]*?^\}/m)?.[0];
const snapshot = source.slice(source.indexOf("DOCKER_RESERVED_TCP_PORTS=''"), source.indexOf('PORT_START=61600'));
const bash = process.platform === 'win32'
    ? ['D:/Program Files/Git/bin/bash.exe', 'C:/Program Files/Git/bin/bash.exe'].find(existsSync) : 'bash';
assert.ok(checker && snapshot && bash);

function run(script) { return spawnSync(bash, ['-c', script], {encoding: 'utf8', windowsHide: true}); }
function status(setup, port) {
    const result = run(setup + '\n' + checker + '\ncheck_port_in_use ' + port + '\ns=$?; printf "RESULT=%s\\n" "$s"');
    assert.equal(result.status, 0, result.stderr);
    return Number(/RESULT=(\d+)/.exec(result.stdout)?.[1]);
}

test('Docker DNAT and future custom Ops bindings remain reserved without ss listeners', () => {
    const setup = 'ss(){ printf "State Recv-Q Send-Q Local Peer\\n"; }; DOCKER_RESERVED_TCP_PORTS=61601; OPS_HTTP_PORT=61602;';
    assert.equal(status(setup, 61601), 0);
    assert.equal(status(setup, 61602), 0);
    assert.equal(status(setup, 61603), 1);
});

test('IPv4/IPv6 listeners are detected and a failed listener probe cannot mean free', () => {
    for (const address of ['0.0.0.0:61601', '[::]:61601'])
        assert.equal(status('ss(){ printf "LISTEN 0 128 ' + address + ' *:*\\n"; };', 61601), 0);
    assert.equal(status('ss(){ return 1; };', 61601), 2);
});

test('actual Docker binding snapshot includes stopped-container TCP contracts and rejects daemon errors', () => {
    const result = run('docker(){ if [ "$1" = ps ]; then printf "abc123\\n"; else printf "61601/80/tcp\\n61602/53/udp\\n61603/1883/tcp\\n"; fi; };\n'
        + snapshot + '\nprintf "PORTS=%s\\n" "$DOCKER_RESERVED_TCP_PORTS"');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /PORTS=61601\n61603/);
    assert.doesNotMatch(result.stdout, /61602/);
    assert.equal(run('docker(){ return 1; };\n' + snapshot).status, 1);
});
