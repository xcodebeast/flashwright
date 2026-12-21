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

/** Flashwright: the networkThrottling context option and context.setNetworkThrottling(). */

import { browserTest as it, expect } from '../config/browserTest';
import type { Page } from 'playwright-core';
import type { TestServer } from '../config/testserver';

const latency = 400;

/** 50 KB, which takes 400 ms at 1000 kbps. */
function serveLargeFile(server: TestServer) {
  server.setRoute('/large', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.end(Buffer.alloc(50_000, 'x'));
  });
}

async function fetchTime(page: Page, url: string, options: { method?: string; body?: string } = {}) {
  return await page.evaluate(
    async ([url, options]) => {
      const start = performance.now();
      const response = await fetch(url, options);
      await response.text();
      return performance.now() - start;
    },
    [url, options] as const
  );
}

it.describe('in Chromium', () => {
  it.skip(({ browserName }) => browserName !== 'chromium');

  it('should delay requests by the latency', async ({ browser, server }) => {
    const context = await browser.newContext({ networkThrottling: { latency } });
    const page = await context.newPage();
    const start = Date.now();
    await page.goto(server.EMPTY_PAGE);
    expect(Date.now() - start).toBeGreaterThanOrEqual(latency);
    expect(await fetchTime(page, '/empty.html')).toBeGreaterThanOrEqual(latency);
    await context.close();
  });

  it('should limit download and upload speed', async ({ browser, server }) => {
    serveLargeFile(server);
    server.setRoute('/upload', (req, res) => {
      req.resume().on('end', () => res.end());
    });
    const context = await browser.newContext({ networkThrottling: { downloadKbps: 1000 } });
    const page = await context.newPage();
    await page.goto(server.EMPTY_PAGE);
    const upload = { method: 'POST', body: 'x'.repeat(50_000) };
    expect(await fetchTime(page, '/large')).toBeGreaterThan(300);
    expect(await fetchTime(page, '/upload', upload)).toBeLessThan(300);

    await context.setNetworkThrottling({ uploadKbps: 1000 });
    expect(await fetchTime(page, '/large')).toBeLessThan(300);
    expect(await fetchTime(page, '/upload', upload)).toBeGreaterThan(300);
    await context.close();
  });

  it('should change during a test and apply to open and new pages', async ({ browser, server }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(server.EMPTY_PAGE);
    expect(await fetchTime(page, '/empty.html')).toBeLessThan(latency);

    await context.setNetworkThrottling({ latency });
    expect(await fetchTime(page, '/empty.html')).toBeGreaterThanOrEqual(latency);
    const [popup] = await Promise.all([page.waitForEvent('popup'), page.evaluate(() => void window.open('/empty.html'))]);
    await popup.waitForLoadState();
    expect(await fetchTime(popup, '/empty.html')).toBeGreaterThanOrEqual(latency);

    await context.setNetworkThrottling(null);
    expect(await fetchTime(page, '/empty.html')).toBeLessThan(latency);
    expect(await fetchTime(popup, '/empty.html')).toBeLessThan(latency);
    await context.close();
  });

  it('should throttle workers and cross-site frames', async ({ browser, server }) => {
    server.setRoute('/worker.js', (_req, res) => {
      res.setHeader('Content-Type', 'text/javascript');
      res.end(`
        onmessage = async () => {
          const start = performance.now();
          await (await fetch('/empty.html')).text();
          postMessage(performance.now() - start);
        };
      `);
    });
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(server.EMPTY_PAGE);
    await page.evaluate(async url => {
      const frame = document.createElement('iframe');
      frame.src = url;
      document.body.append(frame);
      await new Promise(f => (frame.onload = f));
      (window as any).worker = new Worker('/worker.js');
    }, server.CROSS_PROCESS_PREFIX + '/empty.html');
    await context.setNetworkThrottling({ latency });

    const workerTime = await page.evaluate(async () => {
      const worker = (window as any).worker as Worker;
      const answer = new Promise<number>(f => (worker.onmessage = event => f(event.data)));
      worker.postMessage('');
      return await answer;
    });
    expect(workerTime).toBeGreaterThanOrEqual(latency);
    const frameTime = await page.frames()[1].evaluate(async () => {
      const start = performance.now();
      await (await fetch('/empty.html')).text();
      return performance.now() - start;
    });
    expect(frameTime).toBeGreaterThanOrEqual(latency);
    await context.close();
  });

  it('should keep throttling when the context goes offline and back', async ({ browser, server }) => {
    const context = await browser.newContext({ networkThrottling: { latency } });
    const page = await context.newPage();
    await page.goto(server.EMPTY_PAGE);
    await context.setOffline(true);
    await expect(fetchTime(page, '/empty.html')).rejects.toThrow('Failed to fetch');
    await context.setOffline(false);
    expect(await fetchTime(page, '/empty.html')).toBeGreaterThanOrEqual(latency);
    await context.close();
  });

  it('should not slow down fulfilled requests', async ({ browser, server }) => {
    const context = await browser.newContext({ networkThrottling: 'slow-3g' });
    const page = await context.newPage();
    await page.route('**/*', route => route.fulfill({ body: 'fulfilled' }));
    const start = Date.now();
    await page.goto(server.EMPTY_PAGE);
    expect(Date.now() - start).toBeLessThan(2000);
    await context.close();
  });

  it('should know the connections by name', async ({ browser, server }) => {
    const context = await browser.newContext({ networkThrottling: 'fast-3g' });
    const page = await context.newPage();
    await page.goto(server.EMPTY_PAGE);
    expect(await fetchTime(page, '/empty.html')).toBeGreaterThanOrEqual(562);
    await context.setNetworkThrottling('slow-3g');
    expect(await fetchTime(page, '/empty.html')).toBeGreaterThanOrEqual(2000);
    await context.close();
  });

  it('should reject values that make no sense', async ({ browser }) => {
    const newContext = (networkThrottling: any) => browser.newContext({ networkThrottling });
    await expect(newContext('5g')).rejects.toThrow('unknown connection "5g", expected "slow-3g", "fast-3g" or an object');
    await expect(newContext({ latency: -1 })).rejects.toThrow('networkThrottling.latency must be a number of milliseconds, got -1');
    await expect(newContext({ downloadKbps: 0 })).rejects.toThrow('networkThrottling.downloadKbps must be a positive number, got 0');
  });
});

it('should fail with a clear error in other browsers', async ({ browser, browserName }) => {
  it.skip(browserName === 'chromium');
  const message = 'networkThrottling is only supported in Chromium';
  await expect(browser.newContext({ networkThrottling: 'slow-3g' })).rejects.toThrow(message);
  const context = await browser.newContext({ networkThrottling: null });
  await expect(context.setNetworkThrottling({ latency: 100 })).rejects.toThrow(message);
  await context.newPage();
  await context.close();
});
