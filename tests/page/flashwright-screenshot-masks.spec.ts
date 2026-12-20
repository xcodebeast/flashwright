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

import { test as it, expect } from './pageTest';

import type { Route } from 'playwright-core';

it('should draw many screenshot masks in one layout pass', async ({ page, browserName, isBidi, isAndroid, isElectron }) => {
  await page.setContent(
    '<style>div {display:inline-block;width:20px;height:20px;background:black}</style>' +
      Array.from({ length: 200 }, (_, i) => `<div id="r${i}"></div>`).join('')
  );
  const clean = await page.screenshot();
  const expected = await page.screenshot({ mask: [page.locator('div')] });
  expect(expected.equals(clean)).toBe(false);

  const session = browserName === 'chromium' && !isBidi && !isAndroid && !isElectron ? await page.context().newCDPSession(page) : undefined;
  await session?.send('Performance.enable');
  const layouts = async () => {
    const { metrics } = await session!.send('Performance.getMetrics');
    return metrics.find(metric => metric.name === 'LayoutCount')!.value;
  };
  const before = session ? await layouts() : 0;
  const mask = Array.from({ length: 200 }, (_, i) => page.locator('#r' + i));
  const actual = await page.screenshot({ mask });
  if (session) {
    /** Allow for the browser's own capture and cleanup layouts. */
    expect((await layouts()) - before).toBeLessThan(10);
    await session.detach();
  }
  expect(actual.equals(expected)).toBe(true);
  expect((await page.screenshot()).equals(clean)).toBe(true);
});

it('should keep all matches, custom color and empty results when batching masks', async ({ page }) => {
  await page.setContent('<button>One</button><button>Two</button><div>Three</div>');
  const maskColor = '#00ff00';
  const expected = await page.screenshot({ mask: [page.locator('button, div')], maskColor });
  const mask = [page.getByRole('button'), page.locator('missing'), page.getByText('Three')];
  expect((await page.screenshot({ mask, maskColor })).equals(expected)).toBe(true);
  const clean = await page.screenshot();
  expect((await page.screenshot({ mask: [page.locator('a'), page.locator('span')] })).equals(clean)).toBe(true);
});

it('should restore the background after rejecting a deprecated mask selector', async ({ page }) => {
  await page.setContent('<div id="target">Secret</div>');
  const clean = await page.screenshot();
  const mask = [page.locator('div'), page.locator('id:light=target')];
  await expect(page.screenshot({ mask, omitBackground: true })).rejects.toThrow('"id:light" selector is not supported');
  expect((await page.screenshot()).equals(clean)).toBe(true);
});

it('should not resolve a mask inside a missing frame', async ({ page }) => {
  await page.setContent('<div>One</div>');
  const expected = await page.screenshot({ mask: [page.locator('div')] });
  const mask = [page.locator('div'), page.frameLocator('iframe').locator('unknown=target')];
  expect((await page.screenshot({ mask })).equals(expected)).toBe(true);
});

it('should reject ambiguous masks across frames', async ({ page }) => {
  await page.setContent('<div>One</div><p>Two</p><iframe srcdoc="<div>Three</div>"></iframe>');
  const mask = [page.locator('p'), page.frameLocator().locator('div')];
  await expect(page.screenshot({ mask })).rejects.toThrow('frameLocator() matched elements in multiple frames');
});

it('should leave no masks behind in a frame with a stalled navigation', async ({ page, server }) => {
  await page.goto(server.EMPTY_PAGE);
  await page.setContent('<div>One</div><p>Two</p><iframe srcdoc="<div>Three</div>"></iframe>');
  const clean = await page.screenshot();
  const expected = await page.screenshot({ mask: [page.locator('div, p')] });
  let onRoute: (route: Route) => void;
  const blocked = new Promise<Route>(resolve => (onRoute = resolve));
  await page.route('**/hang', onRoute);
  await page.evaluate(() => {
    const frame = document.querySelector('iframe');
    frame.src = '/hang';
    frame.removeAttribute('srcdoc');
  });
  const route = await blocked;
  try {
    const mask = [page.locator('p'), page.frameLocator().locator('div')];
    expect((await page.screenshot({ mask })).equals(expected)).toBe(true);
    expect((await page.screenshot()).equals(clean)).toBe(true);
  } finally {
    await route.fulfill({ body: '' });
  }
});
