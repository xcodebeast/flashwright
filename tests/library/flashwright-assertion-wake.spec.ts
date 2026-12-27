/**
 * Copyright 2018 Google Inc. All rights reserved.
 * Modifications copyright (c) Microsoft Corporation.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { browserTest as it, expect } from '../config/browserTest';

it.use({ failFastWhenIdle: false });

/** Flashwright: the sixth failed check would sleep for 500 ms after missing the only update. */
it('notices a change queued during a failed selector check', async ({ playwright, page }) => {
  await playwright.selectors.register(
    'changeonretry',
    () => {
      let reads = 0;
      let changed = 0;
      return {
        queryAll(root: Document) {
          const target = root.querySelector('button');
          if (target) {
            target.textContent = String(performance.now() - changed);
            return [target];
          }
          if (++reads === 6) {
            queueMicrotask(() => {
              changed = performance.now();
              root.body.appendChild(root.createElement('button'));
            });
          }
          return [];
        },
      };
    },
    { contentScript: true }
  );
  await page.setContent('<main></main>');
  await expect(page.locator('changeonretry=button')).toHaveCount(1, { timeout: 5000 });
  expect(Number(await page.locator('button').textContent())).toBeLessThan(400);
});

it('rechecks concurrent assertions after unrelated mutations and navigation', async ({ page, server }) => {
  await page.setContent('<div hidden>waiting</div>');
  const pending = Promise.all([expect(page.locator('button')).toHaveCount(1), expect(page.locator('main')).toHaveText('ready')]);
  await page.evaluate(() => document.body.appendChild(document.createElement('aside')));
  await page.goto(server.EMPTY_PAGE);
  await page.evaluate(() => {
    document.body.innerHTML = '<button>Go</button>';
    setTimeout(() => document.body.insertAdjacentHTML('beforeend', '<main>ready</main>'), 20);
  });
  await pending;
});
