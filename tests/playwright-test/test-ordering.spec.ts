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

/**
 * Flashwright: with several workers, test groups start longest first, by the durations of the
 * previous run of the same config, unless testOrder is 'file'.
 */

import fs from 'fs';

import { test, expect } from './playwright-test-fixtures';

/** Durations are kept in the system temp directory; give every test its own. */
test.beforeEach(async ({}, testInfo) => {
  fs.mkdirSync(testInfo.outputPath('tmp'), { recursive: true });
});
const env = () => ({ TMPDIR: test.info().outputPath('tmp') });

/**
 * With two workers, the first two queued groups start together and the third starts when one of
 * them ends, so the order of the begin lines shows the order of the queue.
 */
const testFile = (name: string, duration: number) => `
  import { test } from '@playwright/test';
  test('${name}', async () => {
    console.log('\\n%%${name}');
    await new Promise(f => setTimeout(f, ${duration}));
  });
`;
const files = {
  'a.spec.ts': testFile('a', 600),
  'b.spec.ts': testFile('b', 600),
  'c.spec.ts': testFile('c', 1500),
};

test('starts the longest test groups first once their durations are known', async ({ runInlineTest }) => {
  const first = await runInlineTest(files, { workers: 2 }, env());
  expect(first.passed).toBe(3);
  expect(first.outputLines.indexOf('c')).toBe(2);

  const second = await runInlineTest(files, { workers: 2 }, env());
  expect(second.passed).toBe(3);
  expect(second.outputLines.indexOf('c')).toBeLessThan(2);
});

test('keeps the file order with one worker', async ({ runInlineTest }) => {
  await runInlineTest(files, { workers: 2 }, env());
  const result = await runInlineTest(files, { workers: 1 }, env());
  expect(result.outputLines).toEqual(['a', 'b', 'c']);
});

test('keeps the file order with testOrder: file', async ({ runInlineTest }) => {
  await runInlineTest(files, { workers: 2 }, env());
  const result = await runInlineTest(files, { 'workers': 2, 'test-order': 'file' }, env());
  expect(result.outputLines.indexOf('c')).toBe(2);
});

test('agent mode moves a recently failing worker pool first without dropping tests', async ({ runInlineTest }) => {
  const pool = {
    'playwright.config.ts': `export default { agentMode: true, reporter: [['agent'], ['./order.ts']] };`,
    'order.ts': `export default class {
      onTestBegin(test) { console.log('%%begin ' + test.title); }
      onTestEnd(test) { console.log('%%end ' + test.title); }
    }`,
    'a.spec.ts': testFile('a', 200),
    'b.spec.ts': testFile('b', 200),
    'c.spec.ts': `
      import { test as base } from '@playwright/test';
      const test = base.extend({ route: ['ready', { scope: 'worker', auto: true }] });
      test('c', () => { throw new Error('stale balance'); });
    `,
  };
  const agent = { ...env(), AI_AGENT: '1' };
  const first = await runInlineTest(pool, { workers: 2 }, agent);
  expect(first.exitCode).toBe(1);
  expect(first.outputLines.indexOf('begin c')).toBeGreaterThan(1);
  const repeat = await runInlineTest(pool, { workers: 2 }, agent);
  expect(repeat.passed).toBe(2);
  expect(repeat.outputLines.slice(0, 2)).toContain('begin c');
  expect(repeat.output.indexOf('Error: stale balance')).toBeLessThan(repeat.output.indexOf('%%end c'));
  expect(repeat.output).toContain('Error: stale balance');
  expect(repeat.output.match(/Error: stale balance/g)).toHaveLength(1);
});

test('agent mode keeps file order on request and forgets a failure after three passes', async ({ runInlineTest }) => {
  const history = {
    'a.spec.ts': testFile('a', 100),
    'b.spec.ts': testFile('b', 100),
    'c.spec.ts': `import { test } from '@playwright/test';
      test('c', () => {
        console.log('%%c');
        if (process.env.BROKEN) throw new Error('broken');
      });`,
  };
  const agent = { ...env(), FLASHWRIGHT_AGENT_MODE: '1' };
  const run = (options = {}) => runInlineTest(history, { workers: 2, reporter: 'list', ...options }, agent);
  const first = await runInlineTest(history, { workers: 2 }, { ...agent, BROKEN: '1' });
  expect(first.failed).toBe(1);
  expect((await run({ 'test-order': 'file' })).outputLines.indexOf('c')).toBe(2);
  for (let i = 0; i < 3; ++i) {
    const result = await run();
    expect(result.passed).toBe(3);
    expect(result.outputLines.slice(0, 2)).toContain('c');
  }
  expect((await run()).outputLines.indexOf('c')).toBe(2);
});
