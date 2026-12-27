/**
 * Copyright (c) Microsoft Corporation.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/** Flashwright: grouped diagnostics must keep each test's evidence and rerun command. */
import fs from 'fs';

import { expect, test } from './playwright-test-fixtures';

/** Without the first error, which is also printed while the tests run. */
function finalReport(output: string) {
  return output.slice(output.indexOf('\n  1) '));
}

function readSummary() {
  return JSON.parse(fs.readFileSync(test.info().outputPath('test-results', 'summary.json'), 'utf8'));
}

test('groups a login outage in a shared beforeEach, including the assertion call log', async ({ server, runInlineTest }) => {
  server.setRoute('/login', (_, response) => {
    response.writeHead(503, { 'Content-Type': 'text/html' });
    response.end('<h1>Sign-in temporarily unavailable</h1>');
  });
  const result = await runInlineTest(
    {
      'login.spec.ts': `
      import { test, expect } from '@playwright/test';
      test.use({ failFastWhenIdle: false });
      async function login(page) {
        await page.goto('${server.PREFIX}/login');
        await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible({ timeout: 350 });
      }
      test.beforeEach(async ({ page }) => { await login(page); });
      for (let i = 0; i < 3; ++i)
        test('view order ' + i, async () => {});
    `,
    },
    { workers: 1 },
    { AI_AGENT: '1' }
  );
  expect(result.exitCode).toBe(1);
  expect(result.failed).toBe(3);
  expect(result.output).toContain('1) 3 tests failed at login.spec.ts:6:');
  expect(finalReport(result.output).match(/Error: expect\(locator\).toBeVisible\(\) failed/g)).toHaveLength(1);
  expect(finalReport(result.output).match(/Call log:/g)).toHaveLength(1);
  const summary = readSummary();
  expect(summary.failureGroups).toEqual([{ failureIndices: [0, 1, 2] }]);
  for (let i = 0; i < 3; ++i) {
    const label = 'login.spec.ts:10:13 › view order ' + i;
    expect(result.output).toContain('✘ ' + label);
    expect(result.output).toContain('    ' + label);
    expect(result.output.split(label)).toHaveLength(3);
    expect(summary.failures[i]).toMatchObject({
      title: 'view order ' + i,
      location: 'login.spec.ts:10:13',
      errors: [{ message: expect.stringContaining('Call log:') }],
      rerun: 'npx playwright test login.spec.ts:10',
    });
  }
});

test('keeps each caller, step, retry, trace and output next to the affected test', async ({ runInlineTest }) => {
  const result = await runInlineTest(
    {
      'orders.spec.ts': `
      import { test } from '@playwright/test';
      async function unavailable(info) {
        await info.attach('account', { body: 'account ' + info.title, contentType: 'text/plain' });
        console.log('log ' + info.title);
        throw new Error('Login returned 503');
      }
      test('cart', async ({}, info) => {
        await test.step('checkout', async () => await unavailable(info));
      });
      test('search', async () => { throw new Error('Missing search box'); });
      test('orders', async ({}, info) => {
        await test.step('history', async () => await unavailable(info));
      });
    `,
    },
    { reporter: 'agent', retries: 1, trace: 'on', workers: 1 }
  );
  expect(result.failed).toBe(3);
  expect(finalReport(result.output).match(/Error: Login returned 503/g)).toHaveLength(1);
  expect(result.output).toContain('2) orders.spec.ts:11:11 › search');
  expect(result.output).toContain('Error: Missing search box');
  expect(result.output).toContain('Rerun the failures: npx playwright test --last-failed');
  const summary = readSummary();
  expect(summary.version).toBe(1);
  expect(summary.failureGroups).toEqual([{ failureIndices: [0, 2] }]);
  expect(summary.failures.map((f: { title: string }) => f.title)).toEqual(['cart', 'search', 'orders']);
  for (const [index, title, step, line] of [
    [0, 'cart', 'checkout', 8],
    [2, 'orders', 'history', 12],
  ] as const) {
    const label = `orders.spec.ts:${line}:11 › ${title} › ${step}`;
    expect(result.output).toContain(label);
    const member = result.output.split(label)[1].split(/\n {2,4}(?:\d+\) )?orders\.spec\.ts:/)[0];
    expect(member).toContain('orders.spec.ts:' + (line + 1) + ':');
    expect(member).toContain('Retry #1');
    expect(member).toContain('account ' + title);
    expect(member).toContain('| log ' + title);
    const failure = summary.failures[index];
    expect(failure.attempts).toBe(2);
    const trace = failure.attachments.find((a: { name: string }) => a.name === 'trace');
    expect(trace.path).toContain(title);
    expect(member).toContain('playwright show-trace ' + trace.path);
  }
});

test('preserves distinct values, error origins, nested causes and messages beyond the JSON limit', async ({ runInlineTest }) => {
  const result = await runInlineTest(
    {
      'a.spec.ts': `
      import { test, expect } from '@playwright/test';
      function fail(message, cause) { throw new Error(message, { cause: new Error(cause) }); }
      for (const status of [401, 503])
        test('status ' + status, () => fail('GET /login ' + status, 'offline'));
      test('different line', () => { throw new Error('GET /login 503', { cause: new Error('offline') }); });
      test('different cause', () => fail('GET /login 503', 'upstream'));
      for (const id of [1, 2])
        test('long ' + id, () => fail('same\\n'.repeat(45) + id, 'offline'));
      for (const name of ['first', 'second'])
        test(name, () => { expect.soft(1).toBe(2); expect.soft(3).toBe(4); });
      test('first origin', () => { throw new Error('unavailable'); });
      test('second origin', () => { throw new Error('unavailable'); });
    `,
    },
    { reporter: 'agent', workers: 2 }
  );
  expect(result.failed).toBe(10);
  expect(result.output).not.toContain('tests failed at');
  expect(result.output.match(/Received: 3/g)).toHaveLength(2);
  const summary = readSummary();
  expect(summary.failureGroups).toBeUndefined();
  expect(summary.failures[4].errors).toEqual(summary.failures[5].errors);
});

test('groups across projects by final attempt only and keeps other reporters independent', async ({ runInlineTest }) => {
  const result = await runInlineTest(
    {
      'playwright.config.ts': `export default {
      reporter: [['agent'], ['json', { outputFile: 'other.json' }]],
      projects: [{ name: 'one' }, { name: 'two' }],
    };`,
      'a.spec.ts': `
      import { test } from '@playwright/test';
      for (const name of ['a', 'b', 'flaky']) {
        test(name, async ({}, info) => {
          if (!info.retry) throw new Error('initial ' + name);
          if (name !== 'flaky') throw new Error('final ' + name);
        });
      }
    `,
    },
    { retries: 1, workers: 2 }
  );
  expect(result.failed).toBe(4);
  expect(result.flaky).toBe(2);
  expect(result.output).not.toContain('Error: initial');
  expect(finalReport(result.output).match(/Error: final a/g)).toHaveLength(1);
  expect(finalReport(result.output).match(/Error: final b/g)).toHaveLength(1);
  expect(result.output).toContain('[one] › a.spec.ts:4:13 › a');
  expect(result.output).toContain('[two] › a.spec.ts:4:13 › a');
  expect(readSummary().failureGroups).toEqual([{ failureIndices: [0, 2] }, { failureIndices: [1, 3] }]);
  const other = JSON.parse(fs.readFileSync(test.info().outputPath('other.json'), 'utf8'));
  expect(other.failureGroups).toBeUndefined();
  expect(other.suites[0].specs[0].tests[1].results[1].errors[0].message).toContain('final a');
});

test('ignores only ANSI and line endings and leaves failures without an origin separate', async ({ runInlineTest }) => {
  const files = {
    'a.spec.ts': `
      import { test } from '@playwright/test';
      for (const id of [1, 2]) {
        test('styled ' + id, () => {
          const text = id === 1 ? '\\x1b[31mUnavailable\\x1b[0m\\r\\nTry later' : 'Unavailable\\nTry later';
          throw new Error(text);
        });
        test('no origin ' + id, () => { throw 'unavailable'; });
        test('unexpected pass ' + id, () => { test.fail(); });
        test('log ' + id, () => { throw new Error('Request failed\\nCall log:\\n  - attempt ' + id); });
      }
    `,
  };
  const result = await runInlineTest(files, { reporter: 'agent', workers: 2 });
  expect(result.failed).toBe(8);
  expect(readSummary().failureGroups).toEqual([{ failureIndices: [0, 4] }]);
  expect(result.output.match(/Expected to fail, but passed\./g)).toHaveLength(2);
  expect(result.output.match(/Unavailable\n    Try later/g)).toHaveLength(1);
  expect(result.output.match(/Request failed\n    Call log:/g)).toHaveLength(2);
  const list = await runInlineTest(files, { reporter: 'list', workers: 2 }, { FLASHWRIGHT_AGENT_MODE: '0' });
  expect(list.failed).toBe(8);
  expect(list.output).not.toContain('tests failed at');
  expect(list.output).not.toContain('Summary:');
});
