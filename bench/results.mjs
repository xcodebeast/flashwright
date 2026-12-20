import assert from 'node:assert/strict';

const totals = { todomvc: 24, svgomg: 6, shop: 18, inventory: 19, 'workload:assets': 16, 'workload:graphics': 32 };

export function verifyIntentionalFailures(scenario, report) {
  if (scenario !== 'workload:broken' && scenario !== 'workload:failure')
    return;
  const broken = scenario === 'workload:broken';
  const specs = suite => [...suite.specs, ...(suite.suites ?? []).flatMap(specs)];
  for (const spec of report.suites.flatMap(specs)) {
    const shouldFail = !broken || Number(spec.title.split(' ').at(-1)) % 3 === 0;
    for (const test of spec.tests) {
      assert.equal(test.results.length, 1, 'Unexpected retry');
      const result = test.results[0];
      assert.equal(result.status, shouldFail ? 'failed' : 'passed', spec.title);
      if (shouldFail)
        assert.match(result.error?.message ?? '', broken ? /toHaveText/ : /toBeVisible/, spec.title);
    }
  }
}

export function validateRun(scenario, sample, filteredCount) {
  const broken = scenario === 'workload:broken';
  const count = filteredCount ?? totals[scenario] ?? 15;
  assert.ok(Number.isSafeInteger(count) && count > 0, 'No tests ran');
  assert.ok(Number.isFinite(sample.elapsed) && sample.elapsed > 0, 'Missing elapsed time');
  assert.ok(!sample.signal, `Terminated by ${sample.signal}`);
  assert.equal(sample.code, broken ? 1 : 0, 'Unexpected benchmark exit');
  const { expected, unexpected, skipped, flaky, errors } = sample;
  assert.deepEqual({ expected, unexpected, skipped, flaky, errors }, {
    expected: count - (broken ? 5 : 0), unexpected: broken ? 5 : 0, skipped: 0, flaky: 0, errors: 0,
  }, `Unexpected outcomes in ${scenario}`);
  if (scenario === 'shop')
    assert.ok(Number.isFinite(sample.busy) && sample.busy >= 0, 'Missing API wait time');
}

export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
}

export function summarize({ scenario, iterations, engines, results, filtered }) {
  assert.ok(Number.isSafeInteger(iterations) && iterations > 0);
  const count = filtered && scenario !== 'workload:broken' ? results[engines[0]][0].expected : undefined;
  if (filtered)
    assert.ok(Number.isSafeInteger(count), 'Cannot verify filtered failure profiles');
  return Object.fromEntries(engines.map(engine => {
    const runs = results[engine];
    assert.equal(runs.length, iterations, 'Incomplete benchmark');
    for (const sample of runs)
      validateRun(scenario, sample, count);
    return [engine, { elapsed: median(runs.map(r => r.elapsed)), busy: scenario === 'shop' ? median(runs.map(r => r.busy)) : undefined }];
  }));
}
