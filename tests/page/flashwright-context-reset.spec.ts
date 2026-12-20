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
import type { Page } from 'playwright-core';

/** Flashwright: each pair runs on one worker so the second test observes the reset. */
it.describe.configure({ mode: 'default' });
it.skip(({ isAndroid, isElectron }) => isAndroid || isElectron || process.env.PWPAGE_IMPL === 'webkit-webview', 'Requires a runner-managed context');
it.skip(({ browserName, isWindows }) => browserName === 'webkit' && isWindows, 'Windows WebKit disables the Permissions API');

function geolocationPermission(page: Page) {
  return page.evaluate(async () => (await navigator.permissions.query({ name: 'geolocation' })).state);
}

it.describe('configured permissions', () => {
  it.use({ permissions: ['geolocation'] });

  it('clears the configured grant', async ({ page, server }) => {
    await page.goto(server.EMPTY_PAGE);
    expect(await geolocationPermission(page)).toBe('granted');
    await page.context().clearPermissions();
    expect(await geolocationPermission(page)).toBe('prompt');
  });

  it('restores the configured grant for the next test', async ({ page, server }) => {
    await page.goto(server.EMPTY_PAGE);
    expect(await geolocationPermission(page)).toBe('granted');
  });
});

it('adds a temporary grant', async ({ page, server }) => {
  await page.goto(server.EMPTY_PAGE);
  await page.context().grantPermissions(['geolocation'], { origin: server.PREFIX });
  expect(await geolocationPermission(page)).toBe('granted');
});

it('removes the temporary grant for the next test', async ({ page, server }) => {
  await page.goto(server.EMPTY_PAGE);
  expect(await geolocationPermission(page)).toBe('prompt');
});
