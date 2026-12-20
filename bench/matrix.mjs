/**
 * Runs every scenario through bench/run.mjs and prints a stock/fork table.
 * Usage: node bench/matrix.mjs [iterations] [workers,...] [scenario,...]
 */
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { cpus, platform, release, totalmem, arch } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { summarize } from './results.mjs';

const [iterations = '3', workersArg = '1,4', scenariosArg] = process.argv.slice(2);
const scenarios = scenariosArg?.split(',') ?? ['todomvc', 'svgomg', 'shop', 'inventory', ...['noop', 'interaction', 'assertion', 'navigation', 'setup', 'backend', 'failure', 'broken', 'screenshot', 'capture'].map(w => `workload:${w}`)];
/**
 * Time the tests themselves ask to wait, which no framework can remove: the app's own delays and
 * the app server's response time (for the shop, the wall time during which at least one API
 * request was pending, measured in each engine's own runs). For these scenarios the comparison
 * that measures the framework is wall time minus this floor. Assertion timeouts that are meant to
 * expire are not a floor: Flashwright's failFastWhenIdle ends them once nothing can change the page.
 */
const floors = {
  'workload:backend': () => 15 * 20,
  'workload:assertion': () => 15 * 8,
  'shop': busy => busy,
};
const work = resolve('workbench');
mkdirSync(work, { recursive: true });
const directory = mkdtempSync(join(work, 'matrix-'));
console.log(`Raw results: ${directory}`);
const rows = [];
const samples = [];
const standard = !scenariosArg && workersArg === '1,4' && !Object.keys(process.env).some(key =>
  /^(BENCH_|USE_|CONFIG_|EXTRA_ARGS$|STEPS$|HTML_REPORT$|FORK_DIR$|FLASHWRIGHT_ISOLATION$)/.test(key));
const cpu = cpus();
const machine = { platform: platform(), release: release(), arch: arch(), cpu: cpu[0]?.model, cpus: cpu.length, ram: totalmem() };
for (const scenario of scenarios) {
  for (const workers of workersArg.split(',')) {
    const file = join(directory, `cell-${rows.length}.json`);
    const result = spawnSync(process.execPath, [fileURLToPath(new URL('./run.mjs', import.meta.url)), scenario, workers, iterations, 'stock,fork'], {
      encoding: 'utf8', env: { ...process.env, BENCH_RESULT_FILE: file },
    });
    if (result.error || result.signal || result.status !== 0)
      throw result.error ?? new Error(`${scenario} w${workers} failed (${result.signal ?? result.status})\n${result.stdout}\n${result.stderr}`);
    const record = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(record.scenario, scenario);
    assert.equal(record.workers, Number(workers));
    assert.equal(record.iterations, Number(iterations));
    assert.deepEqual(record.engines, ['stock', 'fork']);
    assert.equal(record.filtered, !!process.env.BENCH_ARGS);
    if (samples.length)
      assert.equal(record.metadata.commit, samples[0].metadata.commit, 'Checkout changed during matrix');
    const { stock, fork } = summarize(record);
    samples.push(record);
    const medians = { stock: Math.round(stock.elapsed), fork: Math.round(fork.elapsed) };
    const busy = { stock: Math.round(stock.busy), fork: Math.round(fork.busy) };
    const row = { scenario, workers: Number(workers), stock: medians.stock, fork: medians.fork, speedup: medians.stock / medians.fork };
    assert.ok(Number.isFinite(row.speedup) && row.speedup > 0);
    const floor = !record.filtered && floors[scenario];
    if (floor) {
      row.stockFramework = row.stock - floor(busy.stock);
      row.forkFramework = row.fork - floor(busy.fork);
      assert.ok(row.stockFramework > 0 && row.forkFramework > 0, 'Invalid timing floor');
      row.frameworkSpeedup = row.stockFramework / row.forkFramework;
    }
    rows.push(row);
    const framework = floor ? `  framework: stock ${String(row.stockFramework).padStart(5)} ms  fork ${String(row.forkFramework).padStart(5)} ms  ${row.frameworkSpeedup.toFixed(2)}x` : '';
    console.log(`${scenario.padEnd(22)} w${workers}  stock ${String(row.stock).padStart(6)} ms  fork ${String(row.fork).padStart(6)} ms  ${row.speedup.toFixed(2)}x${framework}`);
  }
}
const atLeast2x = rows.filter(r => r.speedup >= 2).length;
const geo = Math.exp(rows.reduce((a, r) => a + Math.log(r.speedup), 0) / rows.length);
const best = r => Math.max(r.speedup, r.frameworkSpeedup ?? 0);
const bestAtLeast2x = rows.filter(r => best(r) >= 2).length;
console.log(`\n${atLeast2x}/${rows.length} cells at >= 2x wall time; geometric mean ${geo.toFixed(2)}x`);
console.log(`${bestAtLeast2x}/${rows.length} cells at >= 2x on wall time or, for wait-bound scenarios, framework time`);
const json = JSON.stringify({ date: new Date().toISOString(), machine, standard, rows, samples }, null, 2);
writeFileSync(join(directory, 'matrix.json'), json);
if (standard && rows.length === 28) {
  const temp = join(directory, 'latest.tmp');
  writeFileSync(temp, json);
  renameSync(temp, join(work, 'matrix-latest.json'));
}
