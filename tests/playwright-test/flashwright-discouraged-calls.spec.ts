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
 * Flashwright: fixed waits, waits for network idle and ignored timeouts pass, but make tests slow
 * or flaky. The terminal reporters list where they are called (see common/discouragedCalls.ts).
 */

import fs from 'fs';

import { test, expect } from './playwright-test-fixtures';

const files = (prefix: string, config = '{}') => ({
  'playwright.config.ts': `export default ${config};`,
  'helpers.ts': `
    export async function settle(page) {
      await page.waitForTimeout(30);
    }
  `,
  'a.spec.ts': `
    import { test } from '@playwright/test';
    import { settle } from './helpers';
    test('first', async ({ page }) => {
      await page.goto('${prefix}/empty.html', { waitUntil: 'networkidle' });
      await page.waitForLoadState('networkidle');
      await settle(page);
      await settle(page);
    });
    test('second', async ({ page }) => {
      await page.setContent('<button>go</button>');
      await page.waitForTimeout(50);
      await settle(page);
      await page.getByRole('button').isVisible({ timeout: 1000 });
      await page.getByRole('button').isHidden();
    });
  `,
});

test('lists fixed waits, network idle and ignored timeouts after the run', async ({ runInlineTest, server }) => {
  const result = await runInlineTest(files(server.PREFIX), { reporter: 'list', workers: 1 });
  expect(result.exitCode).toBe(0);
  const lines = result.output.split('\n');
  const start = lines.findIndex(line => line.includes('Fixed waits took'));
  /** Fixed waits count the time they asked for, which does not vary. */
  expect(lines.slice(start, start + 8).map(line => line.trimEnd())).toEqual([
    `  Fixed waits took 140ms in 4 calls. Wait for what the test needs instead, with expect() or a locator action:`,
    `    waitForTimeout() at helpers.ts:3:18 (3 calls, 90ms)`,
    `    waitForTimeout() at a.spec.ts:12:18 (50ms)`,
    `  'networkidle' waits for 500 ms without requests and never ends on pages that poll, in 2 calls. Wait for the content instead:`,
    `    goto() at a.spec.ts:5:18`,
    `    waitForLoadState() at a.spec.ts:6:18`,
    `  isVisible() and isHidden() ignore their timeout and return at once, in 1 call. Use expect(locator).toBeVisible() or toBeHidden() to wait:`,
    `    isVisible() at a.spec.ts:14:38`,
  ]);
});

test('agent mode lists them and adds them to the summary', async ({ runInlineTest, server }) => {
  const result = await runInlineTest(files(server.PREFIX), { workers: 1 }, { FLASHWRIGHT_AGENT_MODE: '1' });
  expect(result.exitCode).toBe(0);
  expect(result.output).toContain('  Fixed waits took 140ms in 4 calls.');
  const summary = JSON.parse(fs.readFileSync(test.info().outputPath('test-results', 'summary.json'), 'utf8'));
  expect(summary.discouragedCalls).toEqual([
    { kind: 'waitForTimeout', method: 'waitForTimeout', location: 'helpers.ts:3:18', calls: 3, tests: 2, waitMs: 90 },
    { kind: 'waitForTimeout', method: 'waitForTimeout', location: 'a.spec.ts:12:18', calls: 1, tests: 1, waitMs: 50 },
    { kind: 'networkidle', method: 'goto', location: 'a.spec.ts:5:18', calls: 1, tests: 1 },
    { kind: 'networkidle', method: 'waitForLoadState', location: 'a.spec.ts:6:18', calls: 1, tests: 1 },
    { kind: 'ignoredTimeout', method: 'isVisible', location: 'a.spec.ts:14:38', calls: 1, tests: 1 },
  ]);
});

test('reportDiscouragedCalls: false turns the list off', async ({ runInlineTest, server }) => {
  const result = await runInlineTest(
    files(server.PREFIX, '{ reportDiscouragedCalls: false }'),
    { reporter: 'list', workers: 1 },
    { FLASHWRIGHT_AGENT_MODE: '0' }
  );
  expect(result.exitCode).toBe(0);
  expect(result.output).not.toContain('Fixed waits');
  expect(result.output).not.toContain('networkidle');
});

test('a run without them prints nothing more', async ({ runInlineTest }) => {
  const result = await runInlineTest(
    {
      'a.spec.ts': `
        import { test, expect } from '@playwright/test';
        test('waits for the content', async ({ page }) => {
          await page.setContent('<button>go</button>');
          await expect(page.getByRole('button')).toBeVisible({ timeout: 1000 });
        });
      `,
    },
    { reporter: 'list', workers: 1 }
  );
  expect(result.exitCode).toBe(0);
  expect(result.output).not.toContain('Fixed waits');
  expect(result.output).not.toContain('ignore their timeout');
});
