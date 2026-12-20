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

/** Flashwright: check reuse through the runner, including transitions between tests and workers. */
import { test as base, expect } from './playwright-test-fixtures';

const test = base.extend<{ app: { url: string; requests: string[] } }>({
  app: async ({ server }, use) => {
    const requests: string[] = [];
    server.setRoute('/', (_req, res) => {
      requests.push('/');
      res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
      res.end('<script src="/asset.js"></script>');
    });
    server.setRoute('/asset.js', (_req, res) => {
      requests.push('/asset.js');
      res.writeHead(200, { 'Content-Type': 'application/javascript', 'Cache-Control': 'public, max-age=3600, immutable' });
      res.end('document.title = "loaded"');
    });
    await use({ url: server.PREFIX, requests });
  },
});

test('should keep HTTP responses only between opted-in tests and reset storage', async ({ app, runInlineTest }) => {
  const result = await runInlineTest(
    {
      'a.spec.ts': `
      import { test, expect } from '@playwright/test';
      for (const [index, reuseHttpCache] of [true, true, false, false, true].entries()) {
        test('visit ' + index, { use: { reuseHttpCache } }, async ({ page }) => {
          await page.goto('${app.url}');
          await expect(page).toHaveTitle('loaded');
          expect(await page.evaluate(async () => {
            const previous = [document.cookie, localStorage.length, await caches.keys()];
            document.cookie = 'previous=1';
            localStorage.setItem('previous', 'yes');
            await caches.open('previous');
            return previous;
          })).toEqual(['', 0, []]);
        });
      }
    `,
    },
    { workers: 1 }
  );
  expect(result.exitCode).toBe(0);
  expect(result.passed).toBe(5);
  expect(app.requests).toEqual(['/', '/asset.js', '/', '/', '/asset.js', '/', '/asset.js', '/', '/asset.js']);
});

test('should start cold by default and with strict isolation', async ({ app, runInlineTest }) => {
  for (const use of [{}, { reuseHttpCache: true, isolation: 'strict' }]) {
    const result = await runInlineTest(
      {
        'playwright.config.ts': `export default { use: ${JSON.stringify(use)} };`,
        'a.spec.ts': `
        import { test } from '@playwright/test';
        for (const name of ['first', 'second'])
          test(name, async ({ page }) => { await page.goto('${app.url}'); });
      `,
      },
      { workers: 1 }
    );
    expect(result.exitCode).toBe(0);
    expect(app.requests.splice(0)).toEqual(['/', '/asset.js', '/', '/asset.js']);
  }
});

test('should respect no-store and Vary when a test changes users', async ({ server, runInlineTest }) => {
  server.setRoute('/profile', (req, res) => {
    res.writeHead(200, { 'Cache-Control': 'private, max-age=300', 'Vary': 'Cookie' });
    res.end(req.headers.cookie || 'guest');
  });
  server.setRoute('/fresh', (req, res) => {
    res.writeHead(200, { 'Cache-Control': 'no-store' });
    res.end(req.headers.cookie || 'guest');
  });
  const result = await runInlineTest(
    {
      'a.spec.ts': `
      import { test, expect } from '@playwright/test';
      test.use({ reuseHttpCache: true });
      for (const user of ['user=alex', 'guest']) {
        test(user, async ({ page }) => {
          await page.goto('${server.EMPTY_PAGE}');
          const responses = await page.evaluate(async user => {
            if (user !== 'guest')
              document.cookie = user;
            return Promise.all(['/profile', '/fresh'].map(url => fetch(url).then(r => r.text())));
          }, user);
          expect(responses).toEqual([user, user]);
        });
      }
    `,
    },
    { workers: 1 }
  );
  expect(result.exitCode).toBe(0);
  expect(result.passed).toBe(2);
});

test('should clear cached CORS preflights when reuse is turned off', async ({ server, runInlineTest }) => {
  const methods: string[] = [];
  server.setRoute('/data', (req, res) => {
    methods.push(req.method!);
    res.writeHead(200, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'PUT',
      'Access-Control-Max-Age': '300',
      'Cache-Control': 'no-store',
    });
    res.end('ok');
  });
  const result = await runInlineTest(
    {
      'a.spec.ts': `
      import { test, expect } from '@playwright/test';
      for (const [index, reuseHttpCache] of [true, true, false].entries()) {
        test('put ' + index, { use: { reuseHttpCache } }, async ({ page }) => {
          await page.goto('${server.EMPTY_PAGE}');
          const text = await page.evaluate(url => fetch(url, { method: 'PUT' }).then(r => r.text()), '${server.CROSS_PROCESS_PREFIX}/data');
          expect(text).toBe('ok');
        });
      }
    `,
    },
    { workers: 1 }
  );
  expect(result.exitCode).toBe(0);
  expect(methods).toEqual(['OPTIONS', 'PUT', 'PUT', 'OPTIONS', 'PUT']);
});

test('should let routes and HAR replay override a cached script', async ({ app, runInlineTest }) => {
  const result = await runInlineTest(
    {
      'app.har': JSON.stringify({
        log: {
          entries: [
            {
              request: { method: 'GET', url: app.url + '/asset.js' },
              response: {
                status: 200,
                headers: [{ name: 'Content-Type', value: 'application/javascript' }],
                content: { text: 'document.title = "replayed"' },
              },
            },
          ],
        },
      }),
      'a.spec.ts': `
      import { test, expect } from '@playwright/test';
      test.use({ reuseHttpCache: true });
      test('prime', async ({ page }) => {
        await page.goto('${app.url}');
        await expect(page).toHaveTitle('loaded');
      });
      test('route', async ({ page }) => {
        await page.route('**/asset.js', route => route.fulfill({ body: 'document.title = "routed"' }));
        await page.goto('${app.url}');
        await expect(page).toHaveTitle('routed');
      });
      test('HAR', async ({ page }) => {
        await page.context().routeFromHAR('app.har', { url: '**/asset.js' });
        await page.goto('${app.url}');
        await expect(page).toHaveTitle('replayed');
      });
    `,
    },
    { workers: 1 }
  );
  expect(result.exitCode).toBe(0);
  expect(result.passed).toBe(3);
  expect(app.requests).toEqual(['/', '/asset.js', '/', '/']);
});

test('should start cold when a replacement worker takes a shared browser slot', async ({ app, runInlineTest }) => {
  const result = await runInlineTest(
    {
      'playwright.config.ts': `export default { workersPerProcess: 2, testOrder: 'file', use: { reuseHttpCache: true } };`,
      'a.spec.ts': `
      import { test, expect } from '@playwright/test';
      test('prime', async ({ page }, info) => {
        await expect.poll(() => globalThis.ready).toBe(true);
        await page.goto('${app.url}');
        globalThis.previous = info.workerIndex;
      });
    `,
      'b.spec.ts': `
      import { test, expect } from '@playwright/test';
      test('keep the shared browser open', async ({ browser }) => {
        globalThis.ready = browser.isConnected();
        await expect.poll(() => globalThis.finished).toBe(true);
      });
    `,
      'c.spec.ts': `
      import { test, expect } from '@playwright/test';
      // A different worker fixture forces replacement without changing the launch options.
      test.use({ preloadPages: false });
      test('replacement', async ({ page }, info) => {
        expect(globalThis.previous).toBeDefined();
        expect(info.workerIndex).not.toBe(globalThis.previous);
        await page.goto('${app.url}');
        globalThis.finished = true;
      });
    `,
    },
    { workers: 2 }
  );
  expect(result.exitCode).toBe(0);
  expect(result.passed).toBe(3);
  expect(app.requests).toEqual(['/', '/asset.js', '/', '/asset.js']);
});
