import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

test('parallel checks propagate failures and signals', { skip: process.platform === 'win32' }, () => {
  const run = command => spawnSync(process.execPath, ['utils/concurrently.js', 'true', command]);
  assert.equal(run('true').status, 0);
  assert.equal(run('exit 2').status, 1);
  assert.equal(run('kill -TERM $$').status, 1);
});
