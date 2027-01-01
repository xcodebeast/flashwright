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

test('locateOnlyVisible matches upstream semantics across nested locators, iframes, and context recycling', async ({ runInlineTest }) => {
  const result = await runInlineTest(
    {
      'playwright.config.ts': `
        export default {
          projects: [
            { name: 'chromium', use: { browserName: 'chromium' } },
            { name: 'firefox', use: { browserName: 'firefox' } },
            { name: 'webkit', use: { browserName: 'webkit' } },
          ],
        };
      `,
      'a.spec.ts': `
        import { test, expect } from '@playwright/test';

        const content = \`
          <section hidden><button data-testid="save">Save</button></section>
          <section style="display: contents">
            <button data-testid="save" onclick="this.textContent = 'Saved'">Save<span hidden>marker</span></button>
          </section>
          <iframe srcdoc="<button hidden>Save</button><button>Save</button>"></iframe>
        \`;

        test('defaults to false before toggling', async ({ page }) => {
          await page.setContent(content);
          await expect(page.getByTestId('save')).toHaveCount(2);
          await expect(page.getByTestId('save').click()).rejects.toThrow('strict mode violation');
        });

        test.describe('locateOnlyVisible: true', () => {
          test.use({ locateOnlyVisible: true });

          test('filters locators, nth/first/last, nested locators, and iframes', async ({ page }) => {
            await page.setContent(content);
            const save = page.getByTestId('save');
            await expect(save).toHaveCount(1);
            expect(await save.count()).toBe(1);
            expect(await save.allTextContents()).toEqual(['Savemarker']);
            const [onlySave] = await save.all();
            await expect(onlySave).toHaveText('Savemarker');
            await expect(save.first()).toHaveText('Savemarker');
            await expect(save.last()).toHaveText('Savemarker');
            await expect(save.visible().first()).toHaveCount(1);
            await expect(page.locator('section').first().getByTestId('save')).toHaveCount(1);
            await expect(page.locator('body').filter({ has: save.first().getByText('marker') })).toHaveCount(1);
            await expect(page.locator('button >> nth=0')).toHaveText('Savemarker');
            await expect(page.locator('section').getByTestId('save')).toHaveCount(1);
            await expect(page.locator('section').locator(save)).toHaveCount(1);
            await expect(save.filter({ has: page.getByText('marker') })).toHaveCount(1);
            await expect(save.and(page.locator('button')).or(page.locator('missing'))).toHaveCount(1);
            await expect(save.describe('save button')).toHaveText('Savemarker');
            await save.click();
            await expect(save).toHaveText('Saved');
            await expect(page.frameLocator('iframe').getByText('Save')).toHaveCount(1);
            await expect(page.frameLocator('iframe').first().getByText('Save').first()).toHaveCount(1);
            await expect(page.locator('iframe').contentFrame().locator(page.getByText('Save'))).toHaveCount(1);
            await expect(page.locator('section[hidden]')).toBeHidden();
            await page.locator('section[hidden]').waitFor({ state: 'hidden' });
            expect(await page.$$('button')).toHaveLength(2);
            await expect(save.filter({ visible: false })).toHaveCount(1);
            await expect(save.filter({ visible: false }).first()).toHaveCount(1);
            await expect(save.filter({ visible: false }).describe('hidden save').first()).toHaveCount(1);

            await page.setContent('<input type="file" hidden>');
            const fileInput = page.locator('input').filter({ visible: false });
            await fileInput.setInputFiles({ name: 'file.txt', mimeType: 'text/plain', buffer: Buffer.from('contents') });
            expect(await fileInput.evaluate(input => (input as HTMLInputElement).files![0].name)).toBe('file.txt');
          });
        });

        test('does not leak locateOnlyVisible into subsequent tests in the same worker', async ({ page }) => {
          await page.setContent('<div hidden>One</div><div>Two</div>');
          await expect(page.locator('div')).toHaveCount(2);
          await expect(page.locator('div').first()).toHaveText('One');
        });
      `,
    },
    { workers: 1 }
  );
  expect(result.exitCode).toBe(0);
  expect(result.passed).toBe(9);
});
