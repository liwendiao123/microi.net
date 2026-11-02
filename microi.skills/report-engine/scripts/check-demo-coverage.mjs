#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const dayMs = 86400000;
const supported = new Set(['today', 'week', 'month', 'quarter', 'year', 'lastYear']);

// 输入应先规范成业务时区；此处只比较业务日历日期，避免机器时区改变结果。
function calendarDay(value, dateOnly = false) {
  if (typeof value !== 'string' || !(dateOnly
    ? /^\d{4}-\d{2}-\d{2}$/
    : /^\d{4}-\d{2}-\d{2}(?:$|[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?$)/).test(value)) return null;
  const parts = value.slice(0, 10).split('-').map(Number);
  const d = new Date(0);
  d.setUTCFullYear(parts[0], parts[1] - 1, parts[2]);
  d.setUTCHours(0, 0, 0, 0);
  if (d.toISOString().slice(0, 10) !== value.slice(0, 10)) return null;
  if (value.length > 10) {
    const time = value.slice(11).match(/^(\d{2}):(\d{2})(?::(\d{2}))?/);
    if (!time || Number(time[1]) > 23 || Number(time[2]) > 59 || Number(time[3] || 0) > 59) return null;
    const offset = value.match(/[+-](\d{2}):(\d{2})$/);
    if (offset && (Number(offset[1]) > 23 || Number(offset[2]) > 59)) return null;
  }
  return d.getTime();
}

export function checkDemoCoverage(input) {
  const errors = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, errors: ['Expected an input object'] };
  const anchor = calendarDay(input.asOf, true);
  if (anchor === null) errors.push('asOf must be a valid business calendar date YYYY-MM-DD');
  if (typeof input.dateField !== 'string' || !input.dateField.trim()) errors.push('dateField is required');
  if (!Array.isArray(input.rows)) errors.push('rows must be an array');
  const periods = input.periods ?? ['today', 'week', 'month'];
  const allowEmpty = input.allowEmptyPeriods ?? [];
  for (const [name, values] of [['periods', periods], ['allowEmptyPeriods', allowEmpty]]) {
    if (!Array.isArray(values) || (name === 'periods' && values.length === 0) || values.some(p => !supported.has(p))) errors.push(`${name} must contain supported period names`);
  }
  if (input.requiredStates !== undefined && (!Array.isArray(input.requiredStates) || input.requiredStates.some(s => typeof s !== 'string'))) errors.push('requiredStates must be an array of strings');
  if (input.requiredStates?.length && (typeof input.stateField !== 'string' || !input.stateField.trim())) errors.push('stateField is required with requiredStates');
  if (errors.length) return { ok: false, errors };

  const d = new Date(anchor);
  const y = d.getUTCFullYear(), m = d.getUTCMonth();
  const make = (year, month, day = 1) => {
    const result = new Date(0);
    result.setUTCFullYear(year, month, day); result.setUTCHours(0, 0, 0, 0); return result.getTime();
  };
  const bounds = {
    today: [anchor, anchor + dayMs],
    week: [anchor - ((d.getUTCDay() + 6) % 7) * dayMs, anchor + dayMs],
    month: [make(y, m), anchor + dayMs],
    quarter: [make(y, Math.floor(m / 3) * 3), anchor + dayMs],
    year: [make(y, 0), anchor + dayMs],
    lastYear: [make(y - 1, 0), make(y, 0)],
  };
  const counts = Object.fromEntries(periods.map(p => [p, 0]));
  const states = Object.create(null);
  let earliest = null, latest = null;
  input.rows.forEach((row, index) => {
    const stamp = calendarDay(row?.[input.dateField]);
    if (stamp === null) { errors.push(`rows[${index}].${input.dateField} is missing or invalid`); return; }
    earliest = earliest === null ? stamp : Math.min(earliest, stamp);
    latest = latest === null ? stamp : Math.max(latest, stamp);
    for (const p of periods) if (stamp >= bounds[p][0] && stamp < bounds[p][1]) counts[p]++;
    if (input.stateField) {
      const value = row?.[input.stateField];
      if (typeof value !== 'string' || !value) errors.push(`rows[${index}].${input.stateField} is missing or invalid`);
      else states[value] = (states[value] || 0) + 1;
    }
  });
  for (const p of periods) if (counts[p] === 0 && !allowEmpty.includes(p)) errors.push(`No demo data in required period: ${p}`);
  for (const state of input.requiredStates || []) if (!states[state]) errors.push(`No demo data in required state: ${state}`);
  const date = stamp => stamp === null ? null : new Date(stamp).toISOString().slice(0, 10);
  return { ok: errors.length === 0, asOf: input.asOf, totalRows: input.rows.length, minDate: date(earliest), maxDate: date(latest), periodCounts: counts, stateCounts: states, errors };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    if (!process.argv[2]) throw new Error('Usage: node check-demo-coverage.mjs <input.json>');
    const result = checkDemoCoverage(JSON.parse(fs.readFileSync(process.argv[2], 'utf8')));
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
  } catch (error) {
    console.error(JSON.stringify({ ok: false, errors: [error.message] })); process.exitCode = 1;
  }
}
