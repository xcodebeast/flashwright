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

import { browserTest as it, expect } from '../config/browserTest';

it('should keep custom screenshot masks when the page changes array methods', async ({ browser, playwright }) => {
  await playwright.selectors.register('mask-tag', () => ({
    query: (root, selector) => root.querySelector(selector),
    queryAll: (root, selector) => Array.from(root.querySelectorAll(selector)),
  }));
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.setContent('<div>Secret</div><p>Private</p>');
  const expected = await page.screenshot({ mask: [page.locator('div, p')] });
  await page.evaluate(() => {
    Array.prototype.flatMap = () => [];
  });
  const mask = [page.locator('mask-tag=div'), page.locator('p')];
  expect((await page.screenshot({ mask })).equals(expected)).toBe(true);
  await context.close();
});

it('should enforce the test id policy for every screenshot mask', async ({ browser }) => {
  const context = await browser.newContext({ locatorPolicy: 'test-id' });
  const page = await context.newPage();
  await page.setContent('<div data-testid="target">Secret</div>');
  const mask = [page.getByTestId('target'), page.locator('div')];
  await expect(page.screenshot({ mask })).rejects.toThrow(`locatorPolicy 'test-id' only allows getByTestId() locators`);
  await context.close();
});
