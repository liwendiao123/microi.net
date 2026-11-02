import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkDemoCoverage as check } from './check-demo-coverage.mjs';

const fixture = (asOf, dates, extra = {}) => ({ asOf, dateField: 'OrderDate', rows: dates.map(OrderDate => ({ OrderDate })), ...extra });

test('historic volume cannot satisfy a new default month', () => {
  const result = check(fixture('2026-11-01', Array(120).fill('2026-10-31 09:00:00')));
  assert.equal(result.ok, false); assert.equal(result.periodCounts.month, 0); assert.equal(result.periodCounts.week, 120);
});
test('new data fills month and each period uses its own boundary', () => {
  const result = check(fixture('2026-11-01', ['2026-10-25', '2026-10-26', '2026-10-31', '2026-11-01', '2026-11-02']));
  assert.equal(result.ok, true); assert.deepEqual(result.periodCounts, { today: 1, week: 3, month: 1 });
});
test('Monday and new year do not count preceding Sunday as current week', () => {
  const result = check(fixture('2027-01-04', ['2026-12-31', '2027-01-03', '2027-01-04'], { periods: ['week', 'month', 'quarter', 'year', 'lastYear'] }));
  assert.equal(result.ok, true); assert.deepEqual(result.periodCounts, { week: 1, month: 2, quarter: 2, year: 2, lastYear: 1 });
});
test('leap dates and midnight are valid; impossible dates/times are rejected', () => {
  assert.equal(check(fixture('2028-02-29', ['2028-02-29T00:00:00+08:00'])).ok, true);
  for (const date of ['2027-02-29', '2028-02-30', '2028-02-29 24:00:00', '2028-02-29T00:60:00Z', '2028-02-29T00:00:00+99:00', '']) {
    assert.equal(check(fixture('2028-02-29', [date])).ok, false, date);
  }
});
test('explicitly legitimate empty periods remain empty', () => {
  const result = check(fixture('2026-11-01', ['2026-11-01'], { periods: ['month', 'lastYear'], allowEmptyPeriods: ['lastYear'] }));
  assert.equal(result.ok, true); assert.equal(result.periodCounts.lastYear, 0);
  assert.equal(check(fixture('2026-11-01', [], { allowEmptyPeriods: ['today', 'week', 'month'] })).ok, true);
});
test('state and invalid contract checks fail closed', () => {
  const base = fixture('2026-11-01', ['2026-11-01'], { stateField: 'Status', requiredStates: ['Draft', 'Signed'] });
  base.rows[0].Status = 'Draft'; assert.equal(check(base).ok, false);
  base.rows.push({ OrderDate: '2026-11-01', Status: 'Signed' }); assert.equal(check(base).ok, true);
  for (const change of [{ periods: [] }, { periods: ['all'] }, { allowEmptyPeriods: 'month' }, { asOf: 'invalid' }, { rows: {} }, { requiredStates: 'Draft' }]) assert.equal(check({ ...base, ...change }).ok, false);
});
test('CLI exit status preserves failure and success, and teardown removes its fixture', () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'microi-report-coverage-'));
  try {
    const input = path.join(folder, 'input.json');
    const cli = fileURLToPath(new URL('./check-demo-coverage.mjs', import.meta.url));
    for (const [date, expected] of [['2026-10-31', 1], ['2026-11-01', 0]]) {
      writeFileSync(input, JSON.stringify(fixture('2026-11-01', [date])));
      const run = spawnSync(process.execPath, [cli, input], { encoding: 'utf8' });
      assert.equal(run.status, expected, run.stderr); assert.equal(JSON.parse(run.stdout).ok, expected === 0);
    }
  } finally { rmSync(folder, { recursive: true }); }
});
