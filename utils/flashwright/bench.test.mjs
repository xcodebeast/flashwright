import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { summarize, validateRun, verifyIntentionalFailures } from '../../bench/results.mjs';

const success = { code: 0, expected: 15, unexpected: 0, skipped: 0, flaky: 0, errors: 0, elapsed: 100 };
test('benchmark ratios require the complete outcome profile', () => {
  validateRun('workload:noop', success);
  validateRun('workload:failure', success);
  validateRun('workload:broken', { ...success, expected: 10, unexpected: 5, code: 1 });
  for (const bad of [{}, { ...success, signal: 'SIGTERM' }, { ...success, code: null }, { ...success, code: 1 },
    { ...success, expected: 14 }, { ...success, flaky: 1 }, { ...success, errors: 1 }, { ...success, skipped: 1 }])
    assert.throws(() => validateRun('workload:noop', bad));
  assert.throws(() => validateRun('workload:broken', { ...success, code: 1 }));
  assert.throws(() => validateRun('workload:assets', success));
  const failure = { status: 'failed', error: { message: 'Browser closed' } };
  const spec = { title: 'broken 0', tests: [{ results: [failure] }] };
  assert.throws(() => verifyIntentionalFailures('workload:broken', { suites: [{ specs: [spec] }] }), /broken 0/);
  const record = { scenario: 'workload:noop', iterations: 1, engines: ['stock', 'fork'], results: { stock: [success], fork: [success] } };
  assert.equal(summarize(record).stock.elapsed, 100);
  assert.throws(() => summarize({ ...record, iterations: 2 }));
});

test('a failed child cannot produce ratios or replace the last matrix', { skip: process.platform === 'win32' }, t => {
  mkdirSync('workbench', { recursive: true });
  const cwd = mkdtempSync(resolve('workbench/matrix-test-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(resolve(cwd, 'workbench'));
  const latest = resolve(cwd, 'workbench/matrix-latest.json');
  writeFileSync(latest, 'preserve');
  const result = spawnSync(process.execPath, [resolve('bench/matrix.mjs'), '1', '1', 'workload:noop,workload:broken'], {
    cwd, env: { ...process.env, NODE_BIN: '/usr/bin/false' }, encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /\/usr\/bin\/false/);
  assert.doesNotMatch(result.stdout, /speedup|geometric mean|SUMMARY/);
  assert.equal(readFileSync(latest, 'utf8'), 'preserve');
});

test('a control run validates both child reports and preserves the default matrix', { skip: process.platform === 'win32' }, t => {
  mkdirSync('workbench', { recursive: true });
  const cwd = mkdtempSync(resolve('workbench/matrix-control-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const stock = resolve(cwd, 'workbench/pw-stock/node_modules/@playwright');
  mkdirSync(stock, { recursive: true });
  symlinkSync(resolve('packages/playwright-test'), resolve(stock, 'test'));
  symlinkSync(resolve('packages'), resolve(cwd, 'packages'));
  const fake = resolve(cwd, 'node-stub');
  writeFileSync(fake, `#!/bin/sh
if [ "$1" = "--version" ]; then echo "stub"; exit 0; fi
[ "$FLASHWRIGHT_SESSION" = "0" ] || exit 8
[ "$BENCH_CHROMIUM_EXECUTABLE" = "$0" ] || exit 9
[ -n "$OMIT_REPORT" ] || echo '{"errors":[],"stats":{"expected":15,"unexpected":0,"skipped":0,"flaky":0}}' > report.json
`, { mode: 0o755 });
  const latest = resolve(cwd, 'workbench/matrix-latest.json');
  writeFileSync(latest, 'preserve');
  const run = omit => spawnSync(process.execPath, [resolve('bench/matrix.mjs'), '1', '1', 'workload:noop'], {
    cwd, env: { ...process.env, NODE_BIN: fake, BENCH_CHROMIUM_EXECUTABLE: fake, FLASHWRIGHT_SESSION: '1', OMIT_REPORT: omit }, encoding: 'utf8',
  });
  const good = run('');
  assert.equal(good.status, 0, good.stderr);
  const directory = /^Raw results: (.*)$/m.exec(good.stdout)[1];
  const matrix = JSON.parse(readFileSync(resolve(directory, 'matrix.json'), 'utf8'));
  assert.equal(matrix.samples[0].metadata.control.path, fake);
  assert.equal(matrix.samples[0].results.fork[0].expected, 15);
  const missing = run('yes');
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /no valid JSON report/);
  assert.equal(readFileSync(latest, 'utf8'), 'preserve');
});
