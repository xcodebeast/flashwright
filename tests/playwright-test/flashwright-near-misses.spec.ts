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
 * Flashwright: tests that passed but almost did not. The terminal reporters list assertions,
 * actions and tests that needed most of their timeout, and inputs on a page that was still loading
 * its scripts (see common/nearMisses.ts).
 */

import fs from 'fs';

import { test, expect } from './playwright-test-fixtures';

import type { TestServer } from '../config/testserver';

/** Without the times, which vary. */
const listed = (output: string, header: string) => {
  const lines = output.split('\n').map(line => line.trimEnd());
  const start = lines.findIndex(line => line.includes(header));
  if (start === -1) {
    return undefined;
  }
  const end = lines.findIndex((line, index) => index > start && !line.startsWith('    '));
  return lines.slice(start + 1, end === -1 ? undefined : end).map(line => line.trim().replace(/took [\d.]+m?s/, 'took X'));
};
const kTimeouts = 'Almost timed out.';
const kLoading = `Acted while the page's scripts were still loading`;

const slowTests = {
  'playwright.config.ts': `export default { fullyParallel: true };`,
  'a.spec.ts': `
    import { test, expect } from '@playwright/test';
    const showLater = (page, delay) =>
      page.setContent('<button hidden>go</button><script>setTimeout(() => document.querySelector("button").hidden = false, ' + delay + ')</script>');
    test('assertion', async ({ page }) => {
      await showLater(page, 1750);
      await expect(page.getByRole('button')).toBeVisible({ timeout: 2000 });
    });
    test('negated assertion and action', async ({ page }) => {
      await showLater(page, 1750);
      await expect.soft(page.getByRole('button')).not.toBeHidden({ timeout: 2000 });
      await showLater(page, 1750);
      await page.getByRole('button').click({ timeout: 2000 });
    });
    test('polling', async () => {
      let start = Date.now();
      await expect.poll(() => Date.now() - start > 1700, { timeout: 2000, intervals: [50] }).toBe(true);
      start = Date.now();
      await expect(() => expect(Date.now() - start).toBeGreaterThan(1700)).toPass({ timeout: 2000, intervals: [50] });
    });
    test('with time to spare', async ({ page }) => {
      await showLater(page, 300);
      await expect(page.getByRole('button')).toBeVisible({ timeout: 5000 });
      await showLater(page, 450);
      await expect(page.getByRole('button')).toBeVisible({ timeout: 500 }).catch(() => {});
    });
    test('fails', async ({ page }) => {
      await showLater(page, 1750);
      await expect(page.getByRole('button')).toBeVisible({ timeout: 2000 });
      expect(1).toBe(2);
    });
    test('whole test', async () => {
      test.setTimeout(2000);
      await new Promise(f => setTimeout(f, 1750));
    });
  `,
};
const slowPlaces = [
  'a.spec.ts:11:55 not.toBeHidden()',
  'a.spec.ts:13:38 click()',
  'a.spec.ts:17:94 toBe()',
  'a.spec.ts:19:76 toPass()',
  'a.spec.ts:32:9 test',
  'a.spec.ts:7:46 toBeVisible()',
];

test('lists what almost timed out, in tests that passed', async ({ runInlineTest }) => {
  const result = await runInlineTest(slowTests, { reporter: 'list', workers: 3 }, { FLASHWRIGHT_AGENT_MODE: '1' });
  expect(result.failed).toBe(1);
  const places = listed(result.output, kTimeouts)!;
  expect(places).toHaveLength(6);
  expect(places[5]).toBe('and 1 more');
  for (const place of places.slice(0, 5)) {
    expect(place).toMatch(/^\S+ at a\.spec\.ts:\d+:\d+ \(took X of 2\.0s\)$/);
  }
  expect(result.output).not.toContain(kLoading);
});

test('agent mode adds them to the summary', async ({ runInlineTest }) => {
  await runInlineTest(slowTests, { workers: 3 }, { FLASHWRIGHT_AGENT_MODE: '1' });
  const summary = JSON.parse(fs.readFileSync(test.info().outputPath('test-results', 'summary.json'), 'utf8'));
  expect(summary.nearMisses.map(miss => `${miss.location} ${miss.method}`).sort()).toEqual(slowPlaces);
  for (const miss of summary.nearMisses) {
    expect(miss).toEqual(expect.objectContaining({ kind: 'timeout', calls: 1, tests: 1, timeoutMs: 2000 }));
    expect(miss.usedMs).toBeGreaterThanOrEqual(1600);
    expect(miss.usedMs).toBeLessThanOrEqual(2100);
  }
});

/** The page shows its form at once; the script that handles it takes a while to arrive. */
function serveSlowScript(server: TestServer) {
  server.setRoute('/form.html', (_req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end('<input><button>go</button><script type="module" src="/app.js"></script>');
  });
  server.setRoute('/app.js', (_req, res) => {
    setTimeout(() => {
      res.setHeader('Content-Type', 'text/javascript');
      res.end('document.title = "ready"');
    }, 1000);
  });
}
const loadingTests = (prefix: string) => ({
  'a.spec.ts': `
    import { test, expect } from '@playwright/test';
    test('too early', async ({ page }) => {
      await page.goto('${prefix}/form.html', { waitUntil: 'commit' });
      await page.getByRole('textbox').fill('text');
      await page.getByRole('button').click({ trial: true });
      await page.getByRole('button').click();
      await page.keyboard.press('Tab');
      await expect(page).toHaveTitle('ready');
      await page.getByRole('button').click();
    });
    test('ready', async ({ page }) => {
      await page.goto('${prefix}/form.html');
      await page.getByRole('textbox').fill('text');
      await page.getByRole('button').click();
    });
  `,
});

test('lists inputs on a page that is still loading its scripts', async ({ runInlineTest, server }) => {
  serveSlowScript(server);
  const result = await runInlineTest(loadingTests(server.PREFIX), { reporter: 'list', workers: 1 });
  expect(result.exitCode).toBe(0);
  expect(listed(result.output, kLoading)).toEqual(['fill() at a.spec.ts:5:39', 'click() at a.spec.ts:7:38', 'press() at a.spec.ts:8:27']);
});

test('reportNearMisses: false turns the list off', async ({ runInlineTest, server }) => {
  serveSlowScript(server);
  const result = await runInlineTest(
    { ...loadingTests(server.PREFIX), 'playwright.config.ts': `export default { reportNearMisses: false };` },
    { workers: 1 },
    { FLASHWRIGHT_AGENT_MODE: '1' }
  );
  expect(result.exitCode).toBe(0);
  expect(result.output).not.toContain(kLoading);
  const summary = JSON.parse(fs.readFileSync(test.info().outputPath('test-results', 'summary.json'), 'utf8'));
  expect(summary.nearMisses).toBe(undefined);
});

test('merge-reports lists those of every shard', async ({ runInlineTest, mergeReports, server }) => {
  serveSlowScript(server);
  const files = {
    ...loadingTests(server.PREFIX),
    'b.spec.ts': `
      import { test } from '@playwright/test';
      test('waits', async ({ page }) => {
        await page.waitForTimeout(30);
      });
    `,
    'playwright.config.ts': `export default { reporter: 'blob' };`,
  };
  await runInlineTest(files, { shard: '1/2', workers: 1 });
  await runInlineTest(files, { shard: '2/2', workers: 1 }, { PWTEST_BLOB_DO_NOT_REMOVE: '1' });
  const { exitCode, output } = await mergeReports(test.info().outputPath('blob-report'), {}, { additionalArgs: ['--reporter', 'list'] });
  expect(exitCode).toBe(0);
  expect(listed(output, kLoading)).toEqual(['fill() at a.spec.ts:5:39', 'click() at a.spec.ts:7:38', 'press() at a.spec.ts:8:27']);
  expect(output).toContain('waitForTimeout() at b.spec.ts:4:20');
});
