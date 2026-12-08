import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { crc32 } from 'node:zlib';

const bash = process.platform === 'win32'
    ? ['D:/Program Files/Git/bin/bash.exe', 'C:/Program Files/Git/bin/bash.exe'].find(existsSync)
    : 'bash';
const installer = new URL('../../../数据库、案例、文档、资料/install-microi.sh', import.meta.url);
const functions = readFileSync(new URL('installer-database-functions.sh', installer), 'utf8');
const defaultSql = 'CREATE TABLE example (id int);\n';

function writeZip(file, entries) {
    const members = [];
    const centralDirectory = [];
    let offset = 0;
    for (const entry of entries) {
        const name = Buffer.from(entry.name);
        const data = Buffer.from(entry.data ?? defaultSql);
        const crc = entry.corrupt ? 0 : crc32(data);
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50);
        local.writeUInt16LE(20, 4);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(data.length, 18);
        local.writeUInt32LE(data.length, 22);
        local.writeUInt16LE(name.length, 26);
        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50);
        central.writeUInt16LE(0x0314, 4);
        local.copy(central, 6, 4, 30);
        central.writeUInt32LE(entry.symlink ? 0xa1ff0000 : 0x81a40000, 38);
        central.writeUInt32LE(offset, 42);
        members.push(local, name, data);
        centralDirectory.push(central, name);
        offset += local.length + name.length + data.length;
    }
    const directory = Buffer.concat(centralDirectory);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(directory.length, 12);
    end.writeUInt32LE(offset, 16);
    writeFileSync(file, Buffer.concat([...members, directory, end]));
}

function run(input, args = []) {
    const result = spawnSync(bash, ['-s', '--', ...args], { input: `set -e\n${input}\n`, encoding: 'utf8', timeout: 20000 });
    assert.ifError(result.error);
    return result;
}

function stage(entries, mode = 'normal') {
    const root = mkdtempSync(join(tmpdir(), 'microi-restore-test-'));
    try {
        const archive = join(root, 'fixture.zip');
        writeZip(archive, entries);
        const path = root.replaceAll('\\', '/');
        const result = run(`
${functions}
microi_check_disk_space() { return 1; }
if [[ "$2" == normal ]]; then microi_check_disk_space() { return 0; }; fi
microi_database_name_is_safe() { [[ "$1" =~ ^[a-zA-Z0-9_]+$ ]]; }
stage_database_sql "$1/fixture.zip" "$1/staged.sql" "$1" 1
detect_sql_database_name_from_file "$1/staged.sql" MySql
printf '%s:%s\\n' "$SQL_ARCHIVE_ENTRY" "$SQL_DETECTED_DATABASE_NAME"
`, [path, mode]);
        return { ...result, originalPresent: existsSync(archive), stagedPresent: existsSync(join(root, 'staged.sql')) };
    } finally {
        rmSync(join(root, 'fixture.zip'), { force: true });
        rmSync(join(root, 'staged.sql'), { force: true });
        rmdirSync(root);
    }
}

test('a one-file ZIP with spaces and glob characters is staged without using its name as a pattern', () => {
    const result = stage([{ name: 'backup [1].sql', data: '-- Source Database: fixture\n' + defaultSql }]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /backup \[1\]\.sql:fixture/u);
    assert.ok(result.originalPresent && result.stagedPresent);
});

test('disk budget is checked before creating the SQL output', () => {
    const result = stage([{ name: 'backup.sql' }], 'low-space');
    assert.equal(result.status, 1, result.stderr);
    assert.ok(result.originalPresent);
    assert.equal(result.stagedPresent, false);
});

test('bad CRC, nonregular file, unsafe path and multiple members are rejected', () => {
    const badArchives = [
        [{ name: 'backup.sql', corrupt: true }],
        [{ name: 'backup.sql', symlink: true }],
        [{ name: '../backup.sql' }],
        [{ name: 'first.sql' }, { name: 'second.sql' }],
    ];
    for (const entries of badArchives) {
        const result = stage(entries);
        assert.equal(result.status, 1, result.stderr);
        assert.ok(result.originalPresent);
        assert.doesNotMatch(result.stdout, /backup\.sql:|first\.sql:/u);
    }
});

test('multiple distinct database names are rejected after archive verification', () => {
    const result = stage([{ name: 'backup.sql', data: 'USE first_db;\nUSE second_db;\n' }]);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /多个不同的业务数据库名/u);
});

test('a SQL producer failure is reported and never appends COMMIT', () => {
    const result = run(`
${functions}
tmp=$(mktemp)
trap 'rm -- "$tmp"' EXIT
printf 'INSERT INTO sample VALUES (1);\\n' > "$tmp"
DATABASE_SERVICE_MODE=managed
run_mysql_client() {
  while IFS= read -r line; do printf 'client:%s\\n' "$line"; done
}
cat() { return 74; }
restore_mysql_dump "$tmp"
`);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /MySQL 表或数据导入失败/u);
    assert.doesNotMatch(result.stdout, /client:COMMIT/u);
});

test('non-empty MySQL targets fail the final pre-import check', () => {
    const result = run(`
${functions}
DATABASE_NAME=fixture
run_mysql_client() { printf '1\\t3\\n'; }
verify_mysql_restore_target_empty
`);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /含已有对象/u);
});
