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

import { test, expect } from './playwright-test-fixtures';

test('locateOnlyVisible filters locators and nth/first/last to visible elements', async ({ runInlineTest }) => {
  const result = await runInlineTest({
    'a.spec.ts': `
      import { test, expect } from '@playwright/test';

      test.describe('locateOnlyVisible: true', () => {
        test.use({ locateOnlyVisible: true });

        test('finds only visible elements', async ({ page }) => {
          await page.setContent('<div hidden>One</div><div>Two</div><div style="display:none">Three</div><div>Four</div>');
          await expect(page.locator('div')).toHaveCount(2);
          await expect(page.locator('div').first()).toHaveText('Two');
          await expect(page.locator('div').last()).toHaveText('Four');
          await expect(page.locator('div').nth(1)).toHaveText('Four');
          expect(await page.locator('div').allTextContents()).toEqual(['Two', 'Four']);
          const items = await page.locator('div').all();
          expect(items.length).toBe(2);
          await expect(items[0]).toHaveText('Two');
          await expect(items[1]).toHaveText('Four');
        });

        test('explicit visibility filter takes precedence', async ({ page }) => {
          await page.setContent('<div hidden>One</div><div>Two</div><div hidden>Three</div>');
          await expect(page.locator('div').filter({ visible: false })).toHaveCount(2);
          await expect(page.locator('div').filter({ visible: false }).first()).toHaveText('One');
        });
      });

      test('defaults to false', async ({ page }) => {
        await page.setContent('<div hidden>One</div><div>Two</div>');
        await expect(page.locator('div')).toHaveCount(2);
        await expect(page.locator('div').first()).toHaveText('One');
      });
    `,
  });
  expect(result.exitCode).toBe(0);
  expect(result.passed).toBe(3);
});
